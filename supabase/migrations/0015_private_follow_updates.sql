-- A follow creates private notifications only. Keep legacy event UUIDs so
-- read receipts survive the transition. A new event needs no catalogue row.
alter table video_tags_private.channel_events
  drop constraint channel_events_video_id_fkey,
  alter column video_id set default gen_random_uuid(),
  add column external_id text,
  add column title text,
  add column creator text,
  add column image text,
  add column published_at timestamptz;

update video_tags_private.channel_events e
  set external_id = v.external_id, title = coalesce(nullif(btrim(v.title),''),v.external_id),
      creator = coalesce(nullif(btrim(v.creator),''),nullif(btrim(c.title),''),c.external_id),
      image = coalesce(v.thumbnail_url,''),
      published_at = v.published_at
  from public.videos v, public.channels c where v.id = e.video_id and c.id = e.channel_id;

alter table video_tags_private.channel_events
  alter column external_id set not null,
  alter column title set not null,
  alter column creator set not null,
  alter column image set not null,
  add unique (channel_id,external_id);

-- Only a dated release after this specific follow qualifies. The LEFT JOIN
-- keeps moderation effective if someone separately published the same work.
create or replace function video_tags_private.followed_updates(actor uuid)
returns table(video_id uuid, channel_id uuid, work_id text, created_at timestamptz, unread boolean)
language sql stable set search_path = ''
as $$
  select e.video_id,e.channel_id,c.platform || '-' || e.external_id,e.created_at,r.video_id is null
  from public.follows f
  join public.channels c on c.id = f.channel_id
  join video_tags_private.channel_events e on e.channel_id = f.channel_id
  left join public.videos v on v.platform = c.platform and v.external_id = e.external_id
  left join video_tags_private.channel_reads r on r.video_id = e.video_id and r.user_id = f.user_id
  where f.user_id = actor and e.published_at > f.created_at and e.published_at <= now()
    and v.removed_at is null;
$$;

create or replace function public.channel_feed()
returns jsonb language sql stable security definer set search_path = ''
as $$
  with visible as (
    select c.id,c.platform,c.external_id,coalesce(nullif(c.title,''),c.external_id) as title,
           f.user_id is not null as following,c.last_checked_at as checked_at,
           case when f.user_id is not null and j.status in ('failed','retry') then j.error end as error
    from public.channels c
    left join public.follows f on f.channel_id = c.id and f.user_id = (select auth.uid())
    left join video_tags_private.channel_imports j on j.channel_id = c.id and j.kind = 'poll'
  ), updates as (
    select u.work_id,u.channel_id,u.unread,u.created_at,e.title,e.creator,e.image,e.published_at
      from video_tags_private.followed_updates((select auth.uid())) u
      join video_tags_private.channel_events e on e.video_id = u.video_id
  ), recent as (
    select * from updates where unread
    union all
    (select * from updates where not unread order by published_at desc,work_id limit 100)
  )
  select jsonb_build_object(
    'channels', coalesce((select jsonb_agg(to_jsonb(v) order by v.following desc,v.title,v.id)
                          from visible v),'[]'::jsonb),
    'updates', coalesce((select jsonb_agg(to_jsonb(r) order by r.published_at desc,r.work_id)
                         from recent r),'[]'::jsonb)
  );
$$;

-- Shared, private polling of an existing channel only needs a live follower.
-- Starting imports or resolving a new channel URL still requires its grant.
create or replace function video_tags_private.cancel_unmanaged_imports()
returns void language sql set search_path = ''
as $$
  update video_tags_private.channel_imports j set status = 'cancelled',
    error = case when j.kind <> 'poll' then 'admin_required' end,
    lease = null, lease_until = null, updated_at = clock_timestamp()
    where j.status in ('queued','running','retry') and case when j.kind = 'poll'
      then not exists (select 1 from public.follows f where f.channel_id = j.channel_id)
      else not video_tags_private.can_import(j.user_id, j.access_kind)
    end;
$$;

create or replace function video_tags_private.queue_due_channels()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  started timestamptz := clock_timestamp();
begin
  if not pg_try_advisory_xact_lock(6008, 0) then return; end if;
  perform video_tags_private.cancel_unmanaged_imports();
  delete from video_tags_private.channel_imports p
    where p.kind = 'poll' and (p.status = 'cancelled' or
      (p.status in ('completed','failed') and p.updated_at < started - interval '1 hour'));
  insert into video_tags_private.channel_imports(kind, platform, channel, channel_id, name)
    select 'poll', c.platform, c.external_id, c.id, coalesce(c.title, c.external_id)
    from public.channels c
    where (c.last_checked_at is null or c.last_checked_at <= started - interval '1 hour')
      and not exists (select 1 from video_tags_private.channel_imports i
        where i.channel_id = c.id and i.kind = 'poll')
      and exists (select 1 from public.follows f where f.channel_id = c.id)
    order by c.last_checked_at nulls first, c.id limit 100
    on conflict do nothing;
end;
$$;

create or replace function video_tags_private.authorized_channel_lease(p_id uuid, p_lease uuid)
returns boolean language plpgsql set search_path = ''
as $$
declare
  job video_tags_private.channel_imports%rowtype;
begin
  select * into job from video_tags_private.channel_imports
    where id = p_id and status = 'running' and lease = p_lease and lease_until > clock_timestamp();
  if not found then return false; end if;
  begin
    if job.kind = 'poll' then
      perform 1 from public.follows where channel_id = job.channel_id limit 1 for share;
      if not found then raise insufficient_privilege; end if;
    else
      -- Acquire the grant before the job lock, in the same order as revocation.
      perform video_tags_private.require_import_access(job.user_id, job.access_kind);
    end if;
  exception when insufficient_privilege then
    update video_tags_private.channel_imports set status = 'cancelled',
      error = case when job.kind <> 'poll' then 'admin_required' end,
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

drop function video_tags_private.channel_poll_sponsor(uuid);

-- Overlap checks to allow for delayed indexing, but never scan before the
-- earliest active follow. Only a successfully completed poll moves the mark.
create function video_tags_private.poll_since(p_channel_id uuid)
returns timestamptz language sql stable set search_path = ''
as $$
  select greatest(min(f.created_at), c.last_checked_at - interval '6 hours')
  from public.channels c join public.follows f on f.channel_id = c.id
  where c.id = p_channel_id group by c.last_checked_at;
$$;
revoke all on function video_tags_private.poll_since(uuid) from public, anon, authenticated, service_role;

create or replace function public.claim_channel_import()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  claim jsonb;
  job video_tags_private.channel_imports%rowtype;
begin
  perform video_tags_private.cancel_unmanaged_imports();
  claim := video_tags_private.claim_channel_import();
  if claim is null then return null; end if;
  select * into strict job from video_tags_private.channel_imports where id = (claim->>'id')::uuid;
  return claim || jsonb_build_object('kind', job.access_kind, 'mode', job.kind,
    'name', job.name, 'since', case when job.kind = 'poll'
      then video_tags_private.poll_since(job.channel_id) else job.created_at end);
end;
$$;

-- Determine the write target solely from the leased database job. Even an
-- older worker returning a complete first page cannot publish via a follow.
create or replace function video_tags_private.finish_channel_page(p_id uuid, p_lease uuid, p_page jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  job video_tags_private.channel_imports%rowtype;
  channel_key text := p_page->>'channelId';
  channel_name text := btrim(p_page->>'name');
  channel_uuid uuid;
  next_token text := p_page->>'next';
  v jsonb;
  video_uuid uuid;
  inserted integer := 0;
  position_no integer := 0;
  published timestamptz;
  since_at timestamptz;
  recent_page boolean := true;
begin
  select * into job from video_tags_private.channel_imports where id = p_id for update;
  if not found or job.status <> 'running' or job.lease is distinct from p_lease
    or job.lease_until <= clock_timestamp() then return false; end if;
  if job.kind not in ('import','poll','watch') then raise invalid_parameter_value; end if;
  if jsonb_typeof(p_page) is distinct from 'object'
    or jsonb_typeof(p_page->'channelId') is distinct from 'string'
    or jsonb_typeof(p_page->'name') is distinct from 'string'
    or jsonb_typeof(p_page->'items') is distinct from 'array'
    or not (p_page ?& array['total','next','skipped'])
    or jsonb_typeof(p_page->'next') not in ('string','null')
    or jsonb_typeof(p_page->'total') not in ('number','null')
    or jsonb_typeof(p_page->'skipped') is distinct from 'number'
    or (p_page->>'skipped') !~ '^[0-9]{1,6}$' or (p_page->>'total') !~ '^[0-9]{1,9}$'
    or (job.platform = 'youtube' and channel_key collate "C" !~ '^UC[A-Za-z0-9_-]{22}$')
    or (left(job.channel,1) <> '@' and job.channel <> channel_key)
    or video_tags_private.utf16_length(channel_name) not between 1 and 120
    or channel_name ~ '[[:cntrl:]]'
    or length(next_token) not between 1 and 8191 then
    raise invalid_parameter_value using message = 'Invalid channel page';
  end if;
  if jsonb_array_length(p_page->'items') > 50 then
    raise invalid_parameter_value using message = 'Channel page too large';
  end if;
  if next_token is not null then
    insert into video_tags_private.import_cursors(job_id,digest)
      values (p_id,sha256(convert_to(next_token,'UTF8'))) on conflict do nothing;
    if not found then
      perform public.fail_channel_import(p_id,p_lease,'cursor_loop',false);
      return false;
    end if;
  end if;
  if job.kind = 'poll' then
    channel_uuid := job.channel_id;
    since_at := video_tags_private.poll_since(channel_uuid);
    if since_at is null or not exists (select 1 from public.channels
        where id = channel_uuid and platform = job.platform and external_id = channel_key for update)
      then return false; end if;
  else
    insert into public.channels(platform,external_id,title)
      values (job.platform,channel_key,channel_name)
      on conflict (platform,external_id) do nothing;
    select id into strict channel_uuid from public.channels
      where platform = job.platform and external_id = channel_key for update;
    if job.channel_id is not null and job.channel_id <> channel_uuid then
      raise invalid_parameter_value using message = 'Channel changed mid-import';
    end if;
  end if;

  if job.kind = 'watch' then
    -- Anchor to the request, including time waiting for the provider.
    insert into public.follows(user_id,channel_id,created_at,last_seen_at)
      values(job.user_id,channel_uuid,job.created_at,job.created_at)
      on conflict(user_id,channel_id) do nothing;
    next_token := null;
  end if;

  for v in select value from jsonb_array_elements(p_page->'items') loop
    if jsonb_typeof(v->'id') is distinct from 'string'
      or jsonb_typeof(v->'title') is distinct from 'string'
      or jsonb_typeof(v->'creator') is distinct from 'string'
      or jsonb_typeof(v->'image') is distinct from 'string'
      or (job.platform = 'youtube' and (v->>'id') collate "C" !~ '^[A-Za-z0-9_-]{11}$')
      or (job.platform = 'bilibili' and (v->>'id') collate "C" !~ '^BV[A-Za-z0-9]{10}$')
      or video_tags_private.utf16_length(btrim(v->>'title')) not between 1 and 120
      or video_tags_private.utf16_length(btrim(v->>'creator')) > 120
      or (v->>'title') ~ '[[:cntrl:]]' or (v->>'creator') ~ '[[:cntrl:]]'
      or octet_length(v->>'image') > 200
      or (v->>'image' <> '' and (job.platform <> 'bilibili' or
        (v->>'image') collate "C" !~ '^https://i[0-9]\.hdslb\.com/bfs/([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.(jpe?g|png|webp|avif)$')) then
      raise invalid_parameter_value using message = 'Invalid channel video';
    end if;
    published := (v->>'publishedAt')::timestamptz;
    if published is not null and not isfinite(published) then raise invalid_parameter_value; end if;
    if job.kind='watch' then continue; end if;

    if job.kind = 'poll' then
      if published is null or published <= since_at then
        recent_page := false;
        continue;
      end if;
      if published > clock_timestamp() then continue; end if;
      insert into video_tags_private.channel_events as e
        (channel_id,external_id,title,creator,image,published_at)
        values (channel_uuid,v->>'id',btrim(v->>'title'),
          coalesce(nullif(btrim(v->>'creator'),''),channel_name),v->>'image',published)
        on conflict (channel_id,external_id) do update set published_at = excluded.published_at
          where e.published_at is null;
      position_no := position_no + 1;
      continue;
    end if;

    -- Only an explicitly requested and authorized history import reaches here.
    insert into public.videos(platform,external_id,channel_id,title,creator,thumbnail_url,created_at,published_at)
      values (job.platform,v->>'id',channel_uuid,btrim(v->>'title'),
        coalesce(nullif(btrim(v->>'creator'),''),channel_name), nullif(v->>'image',''),
        job.created_at - interval '1 microsecond' * (job.added + job.skipped + position_no),published)
      on conflict (platform,external_id) do nothing returning id into video_uuid;
    if found then
      insert into video_tags_private.publishers(video_id,user_id) values (video_uuid,job.user_id);
      inserted := inserted + 1;
    else
      update public.videos set channel_id = channel_uuid
        where platform = job.platform and external_id = v->>'id'
          and channel_id is null and removed_at is null;
    end if;
    position_no := position_no + 1;
  end loop;

  if job.kind = 'poll' then
    -- On a fully recent page, follow the provider cursor to catch up after
    -- downtime. Never follow a cursor through an undated or historical page.
    if not recent_page or position_no = 0 then next_token := null; end if;
    if next_token is null then
      update public.channels set last_checked_at = greatest(last_checked_at,job.created_at)
        where id = channel_uuid;
    end if;
  end if;

  update video_tags_private.channel_imports
  set name = channel_name, channel_id = channel_uuid, total = coalesce((p_page->>'total')::integer,total),
    added = added + inserted, skipped = skipped + position_no - inserted + (p_page->>'skipped')::integer,
    cursor_token = next_token, status = case when next_token is null then 'completed' else 'queued' end,
    lease = null, lease_until = null, attempts = 0, error = null,
    updated_at = clock_timestamp(), next_run_at = clock_timestamp() + interval '5 seconds'
  where id = p_id;
  if next_token is null then
    delete from video_tags_private.import_cursors where job_id = p_id;
  end if;
  return true;
end;
$$;
