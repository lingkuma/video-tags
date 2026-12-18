-- Tasks and pagination tokens belong to the requesting account. Only the
-- worker may supply video metadata or advance the committed cursor.
create table video_tags_private.channel_imports (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'import' check (kind in ('import','watch','poll')),
  user_id uuid references auth.users(id) on delete cascade,
  platform text not null check (platform in ('youtube', 'bilibili')),
  channel text not null,
  channel_id uuid references public.channels(id) on delete set null,
  name text not null default '',
  status text not null default 'queued'
    check (status in ('queued','running','retry','failed','completed','cancelled')),
  total integer,
  added integer not null default 0,
  skipped integer not null default 0,
  error text,
  cursor_token text,
  attempts integer not null default 0,
  lease uuid,
  lease_until timestamptz,
  claimed_at timestamptz,
  next_run_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((kind <> 'poll') = (user_id is not null)),
  check ((status = 'running') = (lease is not null and lease_until is not null))
);
create index channel_imports_owner on video_tags_private.channel_imports(user_id, created_at desc);
create index channel_imports_due on video_tags_private.channel_imports(next_run_at)
  where status in ('queued','retry','running');
create index channel_imports_claimed on video_tags_private.channel_imports(claimed_at desc)
  where claimed_at is not null;
create unique index channel_imports_poll on video_tags_private.channel_imports(channel_id)
  where kind = 'poll';

-- A scheduled check can emit at most one event for any platform video.
create table video_tags_private.channel_events (
  video_id uuid primary key references public.videos(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
create index channel_events_recent on video_tags_private.channel_events(channel_id,created_at desc);
alter table video_tags_private.channel_events enable row level security;
revoke all on video_tags_private.channel_events from public, anon, authenticated, service_role;

-- Detect cyclic pagination even when a provider alternates opaque tokens.
create table video_tags_private.import_cursors (
  job_id uuid not null references video_tags_private.channel_imports(id) on delete cascade,
  digest bytea not null,
  primary key (job_id, digest)
);
alter table video_tags_private.channel_imports enable row level security;
alter table video_tags_private.import_cursors enable row level security;
revoke all on video_tags_private.channel_imports, video_tags_private.import_cursors
  from public, anon, authenticated, service_role;

-- When a viewer only wants future videos, remember the first page's IDs
-- without adding the historical videos to the public catalogue.
create table video_tags_private.channel_heads (
  channel_id uuid primary key references public.channels(id) on delete cascade,
  video_keys text[] not null
);
alter table video_tags_private.channel_heads enable row level security;
revoke all on video_tags_private.channel_heads from public,anon,authenticated,service_role;

create function public.start_channel_import(p_platform text, p_channel text, p_watch_only boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  job_id uuid;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_watch_only is null or p_platform is null or p_channel is null or octet_length(p_channel) > 360
    or not (
      (p_platform = 'bilibili' and p_channel collate "C" ~ '^[1-9][0-9]{0,18}$')
      or (p_platform = 'youtube' and (
        p_channel collate "C" ~ '^UC[A-Za-z0-9_-]{22}$'
        -- Keep URL syntax out of the queue. The worker validates Unicode
        -- character categories before encoding the handle for the provider.
        or (p_channel collate "C" ~ '^@[A-Za-z0-9_.\u0080-\U0010FFFF-]{1,64}$'
            and p_channel !~ '[[:cntrl:][:space:]]')
      ))) then
    raise invalid_parameter_value using message = 'Invalid channel';
  end if;
  -- Creation and manual restarts share a per-account admission lock.
  perform pg_advisory_xact_lock(6006, hashtext(actor::text));
  select id into job_id from video_tags_private.channel_imports
    where user_id = actor and platform = p_platform and channel = p_channel
      and kind = case when p_watch_only then 'watch' else 'import' end
      and status in ('queued','retry','running');
  if found then return job_id; end if;
  if exists (select 1 from video_tags_private.channel_imports
      where user_id = actor and status in ('queued','retry','running') offset 2)
    or exists (select 1 from video_tags_private.channel_imports
      where user_id = actor and created_at > clock_timestamp() - interval '1 hour' offset 11)
  then raise sqlstate 'PT429' using message = 'Too many channel imports'; end if;
  insert into video_tags_private.channel_imports(user_id, platform, channel, kind)
    values (actor, p_platform, p_channel, case when p_watch_only then 'watch' else 'import' end)
    returning id into job_id;
  return job_id;
end;
$$;

create function public.list_channel_imports()
returns table(id uuid, platform text, channel text, name text, status text,
              total integer, added integer, skipped integer, error text, updated_at timestamptz,
              channel_id uuid,watch_only boolean)
language sql stable security definer set search_path = ''
as $$
  select j.id,j.platform,j.channel,j.name,j.status,j.total,j.added,j.skipped,j.error,j.updated_at,j.channel_id,j.kind='watch'
  from video_tags_private.channel_imports j where j.user_id = (select auth.uid())
  order by (j.status in ('queued','retry','running')) desc,j.updated_at desc,j.id
  limit 30;
$$;

create function public.control_channel_import(p_id uuid, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  job video_tags_private.channel_imports%rowtype;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('cancel','retry') then
    raise invalid_parameter_value;
  end if;
  perform pg_advisory_xact_lock(6006, hashtext(actor::text));
  select * into job from video_tags_private.channel_imports
    where id = p_id and user_id = actor for update;
  if not found then raise sqlstate 'PT404' using message = 'Unknown import'; end if;
  if p_action = 'cancel' then
    update video_tags_private.channel_imports set status = 'cancelled',
      error = null, lease = null, lease_until = null, updated_at = clock_timestamp()
    where id = p_id and status in ('queued','running','retry');
  elsif job.status in ('failed','cancelled') then
    if exists (select 1 from video_tags_private.channel_imports
          where user_id = actor and status in ('queued','running','retry') offset 2)
      or exists (select 1 from video_tags_private.channel_imports
          where user_id = actor and status in ('queued','running','retry')
          and platform = job.platform and channel = job.channel and kind=job.kind) then
      raise sqlstate 'PT429' using message = 'Too many channel imports';
    end if;
    update video_tags_private.channel_imports set status = 'queued', error = null,
      attempts = 0, next_run_at = greatest(next_run_at, clock_timestamp()),
      updated_at = clock_timestamp() where id = p_id;
  end if;
end;
$$;

create function public.claim_channel_import()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  started timestamptz := clock_timestamp();
  job video_tags_private.channel_imports%rowtype;
begin
  -- Serialize only the brief claim transaction, never the network request.
  if not pg_try_advisory_xact_lock(6007, 0) or exists (
    select 1 from video_tags_private.channel_imports
    where claimed_at > started - interval '5 seconds'
  ) then return null; end if;
  update video_tags_private.channel_imports set status = 'failed', error = 'timeout',
    lease = null, lease_until = null, updated_at = started
    where status = 'running' and lease_until <= started and attempts >= 5;
  select * into job from video_tags_private.channel_imports
    where (status in ('queued','retry') and next_run_at <= started)
       or (status = 'running' and lease_until <= started)
    order by next_run_at, created_at, id limit 1 for update skip locked;
  if not found then return null; end if;
  update video_tags_private.channel_imports set status = 'running', lease = gen_random_uuid(),
    lease_until = started + interval '3 minutes', attempts = attempts + 1,
    claimed_at = started, updated_at = started, error = null
    where id = job.id returning * into job;
  return jsonb_build_object('id', job.id, 'lease', job.lease, 'platform', job.platform,
                            'channel', job.channel, 'cursor', job.cursor_token);
end;
$$;

create function public.fail_channel_import(p_id uuid, p_lease uuid, p_error text, p_retryable boolean)
returns void language sql security definer set search_path = ''
as $$
  update video_tags_private.channel_imports
  set status = case when p_retryable and attempts < 5 then 'retry' else 'failed' end,
      error = case when p_error collate "C" ~ '^[a-zA-Z0-9_-]{1,64}$'
                   then p_error else 'source_error' end,
      lease = null, lease_until = null, updated_at = clock_timestamp(),
      next_run_at = clock_timestamp() + interval '1 minute' * power(2, attempts - 1)
  where id = p_id and status = 'running' and lease = p_lease and lease_until > clock_timestamp();
$$;

create function public.finish_channel_page(p_id uuid, p_lease uuid, p_page jsonb)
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
  prior_check timestamptz;
  reached_known boolean := false;
  baseline text[];
begin
  select * into job from video_tags_private.channel_imports where id = p_id for update;
  if not found or job.status <> 'running' or job.lease is distinct from p_lease
    or job.lease_until <= clock_timestamp() then return false; end if;
  if job.kind = 'poll' and not exists (select 1 from public.follows where channel_id = job.channel_id) then
    update video_tags_private.channel_imports set status = 'cancelled', lease = null,
      lease_until = null, updated_at = clock_timestamp() where id = p_id;
    return false;
  end if;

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
  insert into public.channels(platform,external_id,title)
    values (job.platform,channel_key,channel_name)
    on conflict (platform,external_id) do nothing;
  select id,last_checked_at into strict channel_uuid, prior_check from public.channels
    where platform = job.platform and external_id = channel_key for update;
  if job.channel_id is not null and job.channel_id <> channel_uuid then
    raise invalid_parameter_value using message = 'Channel changed mid-import';
  end if;
  if job.kind = 'poll' then
    select video_keys into baseline from video_tags_private.channel_heads where channel_id=channel_uuid;
  end if;

  -- Keep newest-first source ordering across pages. Never alter existing
  -- attribution, tags, titles, or removed records, even on concurrent posts.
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
    if job.kind='poll' then
      if (v->>'id') = any(baseline) then
        reached_known := true;
        continue;
      end if;
      -- Do not turn a watch-only subscription into a history import.
      if (reached_known and published is null) or (published is not null and published <= prior_check) then
        reached_known := true;
        continue;
      end if;
    end if;
    insert into public.videos(platform,external_id,channel_id,title,creator,thumbnail_url,created_at,published_at)
      values (job.platform,v->>'id',channel_uuid,btrim(v->>'title'),
        coalesce(nullif(btrim(v->>'creator'),''),channel_name), nullif(v->>'image',''),
        job.created_at - interval '1 microsecond' * (job.added + job.skipped + position_no),published)
      on conflict (platform,external_id) do nothing returning id into video_uuid;
    if found then
      insert into video_tags_private.publishers(video_id,user_id) values (video_uuid,job.user_id);
      inserted := inserted + 1;
      if job.kind = 'poll' and prior_check is not null and
         ((published > prior_check and published <= clock_timestamp())
           or (published is null and not reached_known)) then
        insert into video_tags_private.channel_events(video_id,channel_id,created_at)
          values (video_uuid,channel_uuid,job.created_at - interval '1 microsecond' * (job.added + job.skipped + position_no));
      end if;
    else
      reached_known := true;
      update public.videos set channel_id = channel_uuid
        where platform = job.platform and external_id = v->>'id'
          and channel_id is null and removed_at is null;
    end if;
    position_no := position_no + 1;
  end loop;

  if job.kind='watch' then
    if prior_check is null then
      insert into video_tags_private.channel_heads(channel_id,video_keys)
        values(channel_uuid,array(select value->>'id' from jsonb_array_elements(p_page->'items')))
        on conflict(channel_id) do nothing;
      update public.channels set last_checked_at=job.created_at where id=channel_uuid;
    end if;
    insert into public.follows(user_id,channel_id,created_at,last_seen_at)
      values(job.user_id,channel_uuid,clock_timestamp(),clock_timestamp())
      on conflict(user_id,channel_id) do nothing;
    next_token := null;
  end if;
  if job.kind = 'poll' and (prior_check is null or reached_known) then
    next_token := null;
  end if;
  -- Only a completed scan advances the update watermark. A first historical
  -- page establishes it so later history cannot generate update badges.
  if (job.kind = 'poll' and next_token is null)
      or (job.kind = 'import' and job.cursor_token is null and prior_check is null) then
    update public.channels set last_checked_at = greatest(last_checked_at,job.created_at)
      where id = channel_uuid;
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

revoke all on function public.start_channel_import(text,text,boolean), public.list_channel_imports(),
  public.control_channel_import(uuid,text), public.claim_channel_import(),
  public.finish_channel_page(uuid,uuid,jsonb), public.fail_channel_import(uuid,uuid,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.start_channel_import(text,text,boolean), public.list_channel_imports(),
  public.control_channel_import(uuid,text) to authenticated;
grant execute on function public.claim_channel_import(), public.finish_channel_page(uuid,uuid,jsonb),
  public.fail_channel_import(uuid,uuid,text,boolean) to service_role;
