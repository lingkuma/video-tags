-- Each account gets at most one current request per capability. An absent row
-- grants nothing. Administrative access always comes from the live profile.
create table video_tags_private.import_access (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('channel', 'playlist')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'revoked')),
  requested_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  primary key (user_id, kind),
  check ((status = 'pending') = (reviewed_at is null))
);
alter table video_tags_private.import_access enable row level security;
revoke all on video_tags_private.import_access from public, anon, authenticated, service_role;

create function video_tags_private.can_import(actor uuid, kind text)
returns boolean language sql stable set search_path = ''
as $$
  select coalesce($2 in ('channel', 'playlist'), false) and (
    exists (select 1 from public.profiles p where p.id = $1 and p.is_admin)
    or exists (select 1 from video_tags_private.import_access a
      where a.user_id = $1 and a.kind = $2 and a.status = 'approved')
  );
$$;

-- Hold a shared lock on the actual grant until the protected write commits.
create function video_tags_private.require_import_access(actor uuid, kind text)
returns void language plpgsql set search_path = ''
as $$
begin
  if $2 in ('channel', 'playlist') then
    perform 1 from public.profiles p where p.id = $1 and p.is_admin for share;
    if found then return; end if;
    perform 1 from video_tags_private.import_access a
      where a.user_id = $1 and a.kind = $2 and a.status = 'approved' for share;
    if found then return; end if;
  end if;
  raise insufficient_privilege using message = 'Import access required';
end;
$$;

create function public.list_import_access()
returns table(user_id uuid, display_name text, kind text, status text, requested_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.user_id, video_tags_private.visible_nickname(p.display_name), a.kind, a.status, a.requested_at
  from video_tags_private.import_access a join public.profiles p on p.id = a.user_id
  where a.user_id = (select auth.uid()) or (select video_tags_private.is_admin())
  order by (a.status = 'pending') desc, a.requested_at desc, a.user_id, a.kind;
$$;

create function public.request_import_access(p_kind text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then raise insufficient_privilege using message = 'Sign in required'; end if;
  if p_kind is null or p_kind not in ('channel', 'playlist') then
    raise invalid_parameter_value using message = 'Invalid import kind';
  end if;
  if video_tags_private.is_admin() then return; end if;

  -- Repeated clicks must preserve a pending request's version and must
  -- never downgrade an approval. Only a new application gets a new version.
  insert into video_tags_private.import_access as a (user_id, kind)
    values (actor, p_kind)
    on conflict (user_id, kind) do update
    set status = 'pending', reviewed_at = null, reviewed_by = null,
        requested_at = greatest(clock_timestamp(), a.requested_at + interval '1 microsecond')
    where a.status in ('rejected', 'revoked');
end;
$$;

create function public.review_import_access(
  p_user_id uuid, p_kind text, p_status text, p_requested_at timestamptz
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.require_catalog_admin();
  if p_user_id is null or p_requested_at is null
    or p_kind is null or p_kind not in ('channel', 'playlist')
    or p_status is null or p_status not in ('approved', 'rejected', 'revoked') then
    raise invalid_parameter_value using message = 'Invalid import review';
  end if;

  -- Compare and update in a single statement. A stale review cannot change a
  -- later application or overwrite another administrator's decision.
  update video_tags_private.import_access
    set status = p_status, reviewed_by = auth.uid(), reviewed_at = clock_timestamp()
    where user_id = p_user_id and kind = p_kind and requested_at = p_requested_at
      and status = case when p_status = 'revoked' then 'approved' else 'pending' end;
  if not found then raise sqlstate 'PT409' using message = 'import_request_changed'; end if;
end;
$$;

revoke all on function video_tags_private.can_import(uuid, text),
  video_tags_private.require_import_access(uuid, text), public.list_import_access(),
  public.request_import_access(text), public.review_import_access(uuid, text, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.list_import_access(), public.request_import_access(text),
  public.review_import_access(uuid, text, text, timestamptz) to authenticated;
