-- Reuse the existing ticket, lease, cursor and retry machinery. A playlist
-- has multiple creators and never serves as an update subscription.
alter table video_tags_private.channel_imports
  drop constraint channel_imports_kind_check,
  add constraint channel_imports_kind_check check (kind in ('import','watch','poll','playlist')),
  add constraint playlist_source check (kind <> 'playlist' or
    (platform = 'youtube' and channel_id is null and channel collate "C" ~ '^[A-Za-z0-9_-]{10,100}$')),
  add column access_kind text generated always as
    (case when kind = 'playlist' then 'playlist' else 'channel' end) stored;

create table video_tags_private.playlist_import_items (
  job_id uuid not null references video_tags_private.channel_imports on delete cascade,
  video_id uuid not null references public.videos on delete cascade,
  ordinal integer not null,
  primary key (job_id, video_id)
);
alter table video_tags_private.playlist_import_items enable row level security;
revoke all on video_tags_private.playlist_import_items from public, anon, authenticated, service_role;

create or replace function public.start_channel_import(p_platform text, p_channel text, p_watch_only boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.require_import_access(auth.uid(), 'channel');
  return video_tags_private.start_channel_import(p_platform, p_channel, p_watch_only);
end;
$$;

create function public.start_playlist_import(p_playlist_id text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  job_id uuid;
begin
  perform video_tags_private.require_import_access(actor, 'playlist');
  if p_playlist_id is null or p_playlist_id collate "C" !~ '^[A-Za-z0-9_-]{10,100}$' then
    raise invalid_parameter_value using message = 'Invalid playlist';
  end if;
  -- Same admission lock and combined per-account budget as channel jobs.
  perform pg_advisory_xact_lock(6006, hashtext(actor::text));
  select id into job_id from video_tags_private.channel_imports
    where user_id = actor and kind = 'playlist' and channel = p_playlist_id
      and status in ('queued','retry','running');
  if found then return job_id; end if;
  if exists (select 1 from video_tags_private.channel_imports
      where user_id = actor and status in ('queued','retry','running') offset 2)
    or exists (select 1 from video_tags_private.channel_imports
      where user_id = actor and created_at > clock_timestamp() - interval '1 hour' offset 11)
    then raise sqlstate 'PT429' using message = 'Too many imports'; end if;
  insert into video_tags_private.channel_imports(user_id, platform, channel, kind)
    values (actor, 'youtube', p_playlist_id, 'playlist') returning id into job_id;
  return job_id;
end;
$$;

create or replace function public.control_channel_import(p_id uuid, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  scope text;
begin
  select access_kind into scope from video_tags_private.channel_imports
    where id = p_id and user_id = auth.uid();
  if not found then raise sqlstate 'PT404' using message = 'Unknown import'; end if;
  perform video_tags_private.require_import_access(auth.uid(), scope);
  perform video_tags_private.control_channel_import(p_id, p_action);
end;
$$;

drop function public.list_channel_imports();
create function public.list_channel_imports()
returns table(id uuid, platform text, channel text, name text, status text,
              total integer, added integer, skipped integer, error text, updated_at timestamptz,
              channel_id uuid, watch_only boolean, retry_at timestamptz, kind text)
language sql stable security definer set search_path = ''
as $$
  select j.id, j.platform, j.channel, j.name, j.status, j.total, j.added, j.skipped, j.error,
         j.updated_at, j.channel_id, j.kind = 'watch', case when j.status = 'retry' then j.next_run_at end,
         j.access_kind
  from video_tags_private.channel_imports j
  where j.user_id = (select auth.uid()) and video_tags_private.can_import(j.user_id, j.access_kind)
  order by (j.status in ('queued','retry','running')) desc, j.updated_at desc, j.id
  limit 30;
$$;

create function public.list_playlist_import_items(p_id uuid)
returns text[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg('youtube-' || v.external_id order by i.ordinal), '{}'::text[])
    from video_tags_private.channel_imports j
    join video_tags_private.playlist_import_items i on i.job_id = j.id
    join public.videos v on v.id = i.video_id and v.removed_at is null
    where j.id = p_id and j.kind = 'playlist' and j.status = 'completed'
      and j.user_id = (select auth.uid()) and (select video_tags_private.can_import(auth.uid(), 'playlist'));
$$;

revoke all on function public.start_playlist_import(text), public.list_channel_imports(),
  public.list_playlist_import_items(uuid) from public, anon, authenticated, service_role;
grant execute on function public.start_playlist_import(text), public.list_channel_imports(),
  public.list_playlist_import_items(uuid) to authenticated;

-- Keep one shared poll per channel. Only a channel grant can sponsor updates.
-- Preserve the internal result column name used by 0011.
create or replace function video_tags_private.channel_poll_sponsor(p_channel_id uuid)
returns table(admin_id uuid, follower_id uuid) language sql stable set search_path = ''
as $$
  select f.user_id, f.user_id from public.follows f
    where f.channel_id = p_channel_id and video_tags_private.can_import(f.user_id, 'channel')
  union all
  select i.user_id, f.user_id from video_tags_private.channel_imports i
    join public.channels c on c.id = i.channel_id and c.last_checked_at is not null
    join public.follows f on f.channel_id = c.id
    where i.channel_id = p_channel_id and i.kind = 'import' and i.status = 'completed'
      and video_tags_private.can_import(i.user_id, 'channel')
  limit 1;
$$;

create or replace function video_tags_private.cancel_unmanaged_imports()
returns void language sql set search_path = ''
as $$
  update video_tags_private.channel_imports j set status = 'cancelled', error = 'admin_required',
    lease = null, lease_until = null, updated_at = clock_timestamp()
    where j.status in ('queued','running','retry') and case when j.kind = 'poll'
      then not exists (select 1 from video_tags_private.channel_poll_sponsor(j.channel_id))
      else not video_tags_private.can_import(j.user_id, j.access_kind)
    end;
$$;

create function video_tags_private.on_import_revoked()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform video_tags_private.cancel_unmanaged_imports();
  return null;
end;
$$;
revoke all on function video_tags_private.on_import_revoked() from public, anon, authenticated, service_role;
create trigger import_revoked after update of status on video_tags_private.import_access
  for each row when (old.status = 'approved' and new.status <> 'approved')
  execute function video_tags_private.on_import_revoked();

create or replace function public.claim_channel_import()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  claim jsonb;
begin
  perform video_tags_private.cancel_unmanaged_imports();
  claim := video_tags_private.claim_channel_import();
  if claim is null then return null; end if;
  return claim || jsonb_build_object('kind', (select access_kind from video_tags_private.channel_imports
    where id = (claim->>'id')::uuid));
end;
$$;

create or replace function video_tags_private.authorized_channel_lease(p_id uuid, p_lease uuid)
returns boolean language plpgsql set search_path = ''
as $$
declare
  job video_tags_private.channel_imports%rowtype;
  sponsor uuid;
  follower uuid;
begin
  select * into job from video_tags_private.channel_imports
    where id = p_id and status = 'running' and lease = p_lease and lease_until > clock_timestamp();
  if not found then return false; end if;
  -- Acquire the grant before the job lock, in the same order as revocation.
  begin
    sponsor := job.user_id;
    if job.kind = 'poll' then
      select admin_id, follower_id into sponsor, follower
        from video_tags_private.channel_poll_sponsor(job.channel_id);
      if not found then raise insufficient_privilege; end if;
    end if;
    perform video_tags_private.require_import_access(sponsor, job.access_kind);
    if job.kind = 'poll' then
      perform 1 from public.follows where user_id = follower and channel_id = job.channel_id for share;
      if not found then raise insufficient_privilege; end if;
    end if;
  exception when insufficient_privilege then
    update video_tags_private.channel_imports set status = 'cancelled', error = 'admin_required',
      lease = null, lease_until = null, updated_at = clock_timestamp()
      where id = p_id and status = 'running' and lease = p_lease;
    return false;
  end;
  perform 1 from video_tags_private.channel_imports
    where id = p_id and status = 'running' and lease = p_lease and lease_until > clock_timestamp()
    for update;
  return found;
end;
$$;

-- Called only after public.finish_channel_page has validated and locked the lease.
create function video_tags_private.finish_playlist_page(p_id uuid, p_lease uuid, p_page jsonb)
returns boolean language plpgsql set search_path = ''
as $$
declare
  job video_tags_private.channel_imports%rowtype;
  playlist_name text := btrim(p_page->>'name');
  next_token text := p_page->>'next';
  v jsonb;
  author_id uuid;
  video_uuid uuid;
  published timestamptz;
  inserted integer := 0;
  pos integer;
begin
  select * into strict job from video_tags_private.channel_imports where id = p_id and kind = 'playlist';
  if jsonb_typeof(p_page) is distinct from 'object'
    or (p_page->>'playlistId') is distinct from job.channel
    or jsonb_typeof(p_page->'name') is distinct from 'string'
    or video_tags_private.utf16_length(playlist_name) not between 1 and 120
    or playlist_name ~ '[[:cntrl:]]'
    or jsonb_typeof(p_page->'items') is distinct from 'array'
    or jsonb_typeof(p_page->'skipped') is distinct from 'number'
    or (p_page->>'skipped') !~ '^[0-9]{1,2}$'
    or jsonb_typeof(p_page->'total') is distinct from 'number'
    or (p_page->>'total') !~ '^[0-9]{1,9}$'
    or not p_page ? 'next' or jsonb_typeof(p_page->'next') not in ('string','null')
    or length(next_token) not between 1 and 8191 then
    raise invalid_parameter_value using message = 'Invalid playlist page';
  end if;
  if jsonb_array_length(p_page->'items') + (p_page->>'skipped')::integer > 50 then
    raise invalid_parameter_value using message = 'Playlist page too large';
  end if;
  if next_token is not null then
    insert into video_tags_private.import_cursors(job_id,digest)
      values (p_id,sha256(convert_to(next_token,'UTF8'))) on conflict do nothing;
    if not found then
      perform video_tags_private.fail_channel_import(p_id,p_lease,'cursor_loop',false);
      return false;
    end if;
  end if;

  pos := job.added + job.skipped;
  for v in select value from jsonb_array_elements(p_page->'items') loop
    if jsonb_typeof(v->'id') is distinct from 'string'
      or (v->>'id') collate "C" !~ '^[A-Za-z0-9_-]{11}$'
      or jsonb_typeof(v->'channelId') is distinct from 'string'
      or (v->>'channelId') collate "C" !~ '^UC[A-Za-z0-9_-]{22}$'
      or jsonb_typeof(v->'title') is distinct from 'string'
      or jsonb_typeof(v->'creator') is distinct from 'string'
      or video_tags_private.utf16_length(btrim(v->>'title')) not between 1 and 120
      or video_tags_private.utf16_length(btrim(v->>'creator')) not between 1 and 120
      or (v->>'title') ~ '[[:cntrl:]]' or (v->>'creator') ~ '[[:cntrl:]]' then
      raise invalid_parameter_value using message = 'Invalid playlist video';
    end if;
    published := (v->>'publishedAt')::timestamptz;
    if published is not null and not isfinite(published) then raise invalid_parameter_value; end if;

    insert into public.channels(platform,external_id,title)
      values ('youtube',v->>'channelId',btrim(v->>'creator'))
      on conflict (platform,external_id) do nothing;
    select id into strict author_id from public.channels
      where platform = 'youtube' and external_id = v->>'channelId';
    insert into public.videos(platform,external_id,channel_id,title,creator,created_at,published_at)
      values ('youtube',v->>'id',author_id,btrim(v->>'title'),btrim(v->>'creator'),
              job.created_at - interval '1 microsecond' * pos,published)
      on conflict (platform,external_id) do nothing returning id into video_uuid;
    if found then
      insert into video_tags_private.publishers(video_id,user_id) values (video_uuid,job.user_id);
      inserted := inserted + 1;
    else
      select id into video_uuid from public.videos
        where platform = 'youtube' and external_id = v->>'id' and removed_at is null;
      update public.videos set channel_id = author_id
        where id = video_uuid and channel_id is null and removed_at is null;
    end if;
    if video_uuid is not null then
      insert into video_tags_private.playlist_import_items(job_id,video_id,ordinal)
        values (p_id,video_uuid,pos) on conflict do nothing;
    end if;
    pos := pos + 1;
  end loop;
  update video_tags_private.channel_imports
    set name = playlist_name, total = (p_page->>'total')::integer,
        added = added + inserted,
        skipped = skipped + jsonb_array_length(p_page->'items') - inserted + (p_page->>'skipped')::integer,
        cursor_token = next_token, status = case when next_token is null then 'completed' else 'queued' end,
        lease = null, lease_until = null, attempts = 0, error = null,
        updated_at = clock_timestamp(), next_run_at = clock_timestamp() + interval '5 seconds'
    where id = p_id;
  if next_token is null then delete from video_tags_private.import_cursors where job_id = p_id; end if;
  return true;
end;
$$;
revoke all on function video_tags_private.finish_playlist_page(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.finish_channel_page(p_id uuid, p_lease uuid, p_page jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not video_tags_private.authorized_channel_lease(p_id, p_lease) then return false; end if;
  if exists (select 1 from video_tags_private.channel_imports where id = p_id and kind = 'playlist') then
    return video_tags_private.finish_playlist_page(p_id, p_lease, p_page);
  end if;
  return video_tags_private.finish_channel_page(p_id, p_lease, p_page);
end;
$$;
