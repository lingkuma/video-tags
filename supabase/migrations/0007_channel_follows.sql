-- Event receipts are private and are removed with the follow relationship.
-- A later re-follow starts from a new baseline.
create table video_tags_private.channel_reads (
  user_id uuid not null,
  channel_id uuid not null,
  video_id uuid not null references video_tags_private.channel_events(video_id) on delete cascade,
  primary key(user_id,video_id),
  foreign key(user_id,channel_id) references public.follows(user_id,channel_id) on delete cascade
);
create index channel_reads_follow on video_tags_private.channel_reads(user_id,channel_id);
alter table video_tags_private.channel_reads enable row level security;
revoke all on video_tags_private.channel_reads from public, anon, authenticated, service_role;

-- Reuse a single task per followed channel, regardless of follower count.
-- Scheduling never resets a lease or a retry in flight. A failed check keeps
-- its last successful watermark, with a one-hour cooldown before a new run.
create function video_tags_private.queue_due_channels()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  started timestamptz := clock_timestamp();
begin
  if not pg_try_advisory_xact_lock(6008, 0) then return; end if;
  delete from video_tags_private.channel_imports p
    where p.kind = 'poll' and not exists (
      select 1 from public.follows f where f.channel_id = p.channel_id
    );
  -- Recycle terminal jobs. Cascading deletion clears old cursor hashes.
  delete from video_tags_private.channel_imports p
    where p.kind = 'poll' and p.status in ('completed','failed','cancelled')
      and p.updated_at < started - interval '1 hour';
  insert into video_tags_private.channel_imports(kind,platform,channel,channel_id,name)
  select 'poll', c.platform,c.external_id,c.id,coalesce(c.title,c.external_id)
    from public.channels c
    where exists (select 1 from public.follows f where f.channel_id = c.id)
      -- The history import can take days on a large channel. Once the
      -- initial page has established a baseline, updates can run alongside it.
      and not exists (select 1 from video_tags_private.channel_imports i
        where i.channel_id = c.id and i.kind = 'poll')
      and (c.last_checked_at is null or c.last_checked_at <= started - interval '1 hour')
    order by c.last_checked_at nulls first,c.id limit 100
    on conflict do nothing;
end;
$$;
revoke all on function video_tags_private.queue_due_channels()
  from public, anon, authenticated, service_role;

create function public.follow_channel(p_id uuid,p_enabled boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_id is null or p_enabled is null then raise invalid_parameter_value; end if;
  if p_enabled then
    if not exists (select 1 from public.channels where id = p_id) then
      raise sqlstate 'PT404' using message = 'Unknown channel';
    end if;
    insert into public.follows(user_id,channel_id,created_at,last_seen_at)
      values (actor,p_id,clock_timestamp(),clock_timestamp())
      on conflict (user_id,channel_id) do nothing;
  else
    delete from public.follows where user_id = actor and channel_id = p_id;
  end if;
end;
$$;

-- Do not surface a historical video just because its import happened after
-- a follow. When providers lack absolute dates, polling uses page position
-- before the first known video and excludes the initial baseline scan.
create function video_tags_private.followed_updates(actor uuid)
returns table(video_id uuid, channel_id uuid, work_id text, created_at timestamptz, unread boolean)
language sql stable set search_path = ''
as $$
  select e.video_id,e.channel_id,v.platform || '-' || v.external_id,e.created_at,r.video_id is null
  from public.follows f
  join video_tags_private.channel_events e on e.channel_id = f.channel_id
  join public.videos v on v.id = e.video_id and v.removed_at is null
  left join video_tags_private.channel_reads r on r.video_id = e.video_id and r.user_id = f.user_id
  where f.user_id = actor and e.created_at > f.created_at
    and (v.published_at is null or v.published_at > f.created_at);
$$;
revoke all on function video_tags_private.followed_updates(uuid)
  from public, anon, authenticated, service_role;

create function public.read_channel_updates(p_work_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_work_id is not null and p_work_id collate "C" !~ '^(youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$'
    then raise invalid_parameter_value; end if;
  insert into video_tags_private.channel_reads(user_id,channel_id,video_id)
    select actor,u.channel_id,u.video_id from video_tags_private.followed_updates(actor) u
    where u.unread and (p_work_id is null or u.work_id = p_work_id)
    on conflict do nothing;
  if p_work_id is null then
    update public.follows set last_seen_at = clock_timestamp() where user_id = actor;
  end if;
end;
$$;

create function public.channel_feed()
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
    select u.work_id,u.channel_id,u.unread,u.created_at from
      video_tags_private.followed_updates((select auth.uid())) u
  ), recent as (
    select * from updates where unread
    union all
    (select * from updates where not unread order by created_at desc,work_id limit 100)
  )
  select jsonb_build_object(
    'channels', coalesce((select jsonb_agg(to_jsonb(v) order by v.following desc,v.title,v.id)
                          from visible v),'[]'::jsonb),
    'updates', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.work_id)
                         from recent r),'[]'::jsonb)
  );
$$;

revoke all on function public.follow_channel(uuid,boolean), public.read_channel_updates(text),
  public.channel_feed() from public, anon, authenticated, service_role;
grant execute on function public.channel_feed() to anon, authenticated;
grant execute on function public.follow_channel(uuid,boolean), public.read_channel_updates(text)
  to authenticated;
