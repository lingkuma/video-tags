-- Enabled means invite-only. The singleton is locked during registration so
-- pausing signups also waits for inserts already consuming an invitation.
create table video_tags_private.registration_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true
);
insert into video_tags_private.registration_settings default values;

create table video_tags_private.registration_invites (
  code text primary key check (code ~ '^[A-F0-9]{24}$'),
  max_uses integer not null check (max_uses between 1 and 10000),
  use_count integer not null default 0 check (use_count between 0 and max_uses),
  enabled boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);
alter table video_tags_private.registration_settings enable row level security;
alter table video_tags_private.registration_invites enable row level security;
revoke all on video_tags_private.registration_settings, video_tags_private.registration_invites
  from public, anon, authenticated, service_role;

create function public.registration_status()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('enabled', exists (
    select 1 from video_tags_private.registration_settings where enabled
  ));
$$;

create function public.admin_registration_status(p_enabled boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.require_catalog_admin();
  update video_tags_private.registration_settings set enabled = p_enabled where singleton;
  return found;
end;
$$;

create function public.admin_create_invite(p_code text, p_max_uses integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  invitation video_tags_private.registration_invites%rowtype;
begin
  perform video_tags_private.require_catalog_admin();
  insert into video_tags_private.registration_invites(code, max_uses)
    values (upper(btrim(p_code)), p_max_uses) returning * into invitation;
  return to_jsonb(invitation);
end;
$$;

create function public.admin_list_invites()
returns table(code text, max_uses integer, use_count integer, enabled boolean, created_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.require_catalog_admin();
  return query
    select i.code, i.max_uses, i.use_count, i.enabled, i.created_at
    from video_tags_private.registration_invites i order by i.created_at desc, i.code;
end;
$$;

create function public.admin_update_invite(p_code text, p_max_uses integer, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.require_catalog_admin();
  if p_max_uses is null and p_enabled is null then
    raise invalid_parameter_value using message = 'Missing invitation changes';
  end if;
  -- A null field leaves its current value intact, including concurrent edits.
  update video_tags_private.registration_invites
    set max_uses = coalesce(p_max_uses, max_uses), enabled = coalesce(p_enabled, enabled)
    where code = upper(btrim(p_code)) and (p_max_uses is null or p_max_uses >= use_count);
  if not found then raise sqlstate 'PT409' using message = 'invitation_changed'; end if;
  return true;
end;
$$;

-- Every Auth provider must pass through this insert. Recheck capacity in the
-- UPDATE itself after any concurrent writer commits. Failed inserts roll back
-- the increment with the rest of the Auth transaction.
create function video_tags_private.require_registration_invite()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform 1 from video_tags_private.registration_settings where enabled for share;
    if not found then raise insufficient_privilege using message = 'registration_paused'; end if;

    update video_tags_private.registration_invites
      set use_count = use_count + 1
      where code = upper(btrim(new.raw_user_meta_data ->> 'invite_code'))
        and enabled and use_count < max_uses;
    if not found then raise insufficient_privilege using message = 'invite_required'; end if;
  end if;

  -- Auth can write metadata again after insert. Never keep a shareable code
  -- in the user's profile or future JWTs, and never consume a code on update.
  if jsonb_typeof(new.raw_user_meta_data) = 'object' then
    new.raw_user_meta_data := new.raw_user_meta_data - 'invite_code';
  end if;
  return new;
end;
$$;

revoke all on function video_tags_private.require_registration_invite(),
  public.registration_status(), public.admin_registration_status(boolean),
  public.admin_create_invite(text, integer), public.admin_list_invites(),
  public.admin_update_invite(text, integer, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.registration_status() to anon, authenticated;
grant execute on function public.admin_registration_status(boolean),
  public.admin_create_invite(text, integer), public.admin_list_invites(),
  public.admin_update_invite(text, integer, boolean) to authenticated;

create trigger video_tags_registration_invite
before insert or update of raw_user_meta_data on auth.users
for each row execute function video_tags_private.require_registration_invite();
