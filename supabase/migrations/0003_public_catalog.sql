-- The catalogue shares the platform/ID identity and unique index on videos.
-- Publisher attribution never appears on a publicly selectable table.
alter table public.videos
  add column creator text not null default '',
  add column catalog_tags text[] not null default '{}',
  add column removed_at timestamptz;

create index videos_visible_order on public.videos (created_at desc, id desc)
  where removed_at is null;

create table video_tags_private.publishers (
  video_id uuid primary key references public.videos (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null
);
create index publishers_user_id on video_tags_private.publishers (user_id);

create table video_tags_private.removed_samples (
  work_id text primary key check (work_id ~ '^demo-[1-6]$'),
  removed_at timestamptz not null default now()
);

create table video_tags_private.publish_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  attempts timestamptz[] not null default '{}'
);

alter table video_tags_private.publishers enable row level security;
alter table video_tags_private.removed_samples enable row level security;
alter table video_tags_private.publish_limits enable row level security;
revoke all on video_tags_private.publishers, video_tags_private.removed_samples,
  video_tags_private.publish_limits from public, anon, authenticated, service_role;

-- Also hide removed videos when clients bypass the catalogue and read the base
-- table. Enumerate public columns so future private columns remain private.
alter policy videos_read on public.videos using (removed_at is null);
revoke all on public.videos from public, anon, authenticated;
grant select (id, platform, external_id, channel_id, title, thumbnail_url, duration_sec,
  published_at, embeddable, created_at, creator, catalog_tags)
  on public.videos to anon, authenticated;

create or replace view public.public_tag_counts
with (security_barrier = true, security_invoker = false) as
select g.tag_id, g.target_type, g.target_id, count(*) as tagging_count
from public.taggings g
join public.tags t on t.id = g.tag_id and t.scope = 'public'
where g.target_type = 'channel' or exists (
  select 1 from public.videos v where v.id = g.target_id and v.removed_at is null
)
group by g.tag_id, g.target_type, g.target_id;

create function public.catalog_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select video_tags_private.is_admin();
$$;

create function public.read_catalog(p_offset integer, p_limit integer)
returns table (work_id text, title text, creator text, tags text[], mine boolean)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 500 then
    raise invalid_parameter_value using message = 'Invalid catalogue page';
  end if;

  return query
    select works.work_id, works.title, works.creator, works.tags, works.mine
    from (
      select v.platform || '-' || v.external_id as work_id,
             coalesce(nullif(v.title, ''), v.external_id) as title,
             v.creator, v.catalog_tags as tags,
             coalesce(p.user_id = actor, false) as mine,
             v.created_at, v.id, 0 as sample_number
      from public.videos v
      left join video_tags_private.publishers p on p.video_id = v.id
      where v.removed_at is null
        and ((v.platform = 'youtube' and v.external_id collate "C" ~ '^[A-Za-z0-9_-]{11}$')
          or (v.platform = 'bilibili' and v.external_id collate "C" ~ '^BV[A-Za-z0-9]{10}$'))
      union all
      select 'demo-' || n, '', '', '{}'::text[], false, '-infinity'::timestamptz, null::uuid, n
      from generate_series(1, 6) n
      where not exists (
        select 1 from video_tags_private.removed_samples s where s.work_id = 'demo-' || n
      )
    ) works
    order by works.created_at desc, works.id desc nulls last, works.sample_number
    limit p_limit offset p_offset;
end;
$$;

-- Match the UTF-16 length limits used by the browser, including emoji.
create function video_tags_private.utf16_length(value text)
returns integer
language sql immutable strict
set search_path = ''
as $$
  select length(value) + length(regexp_replace(value collate "C", '[\u0001-\uFFFF]', '', 'g'));
$$;
revoke all on function video_tags_private.utf16_length(text) from public, anon, authenticated, service_role;

create function public.publish_work(
  p_platform text, p_external_id text, p_title text, p_creator text, p_tags text[],
  p_image text default ''
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  tag text;
  clean_tags text[] := '{}';
  recent timestamptz[];
  started timestamptz;
  new_id uuid;
begin
  if actor is null then
    raise insufficient_privilege using message = 'Sign in to publish';
  end if;
  if p_platform is null or p_external_id is null
    or not ((p_platform = 'youtube' and p_external_id collate "C" ~ '^[A-Za-z0-9_-]{11}$')
      or (p_platform = 'bilibili' and p_external_id collate "C" ~ '^BV[A-Za-z0-9]{10}$'))
    or p_title is null or octet_length(p_title) > 1024
    or p_creator is null or octet_length(p_creator) > 1024
    or p_tags is null or cardinality(p_tags) > 20 or array_ndims(p_tags) > 1 then
    raise invalid_parameter_value using message = 'Invalid catalogue submission';
  end if;
  -- Match the Bilibili metadata adapter. YouTube covers are derived from the ID.
  if p_image is null or octet_length(p_image) > 200 or (p_image <> '' and (
    p_platform <> 'bilibili' or p_image collate "C" !~
      '^https://i[0-9]\.hdslb\.com/bfs/([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.(jpe?g|png|webp|avif)$'
  )) then
    raise invalid_parameter_value using message = 'Invalid work image';
  end if;
  p_title := btrim(p_title, whitespace);
  p_creator := btrim(p_creator, whitespace);
  if video_tags_private.utf16_length(p_title) not between 1 and 120
    or video_tags_private.utf16_length(p_creator) > 120
    or p_title ~ '[[:cntrl:]]' or p_creator ~ '[[:cntrl:]]' then
    raise invalid_parameter_value using message = 'Invalid title or creator';
  end if;

  foreach tag in array p_tags loop
    if tag is null or octet_length(tag) > 256 then
      raise invalid_parameter_value using message = 'Invalid tag';
    end if;
    tag := btrim(normalize(tag, NFKC), whitespace);
    if video_tags_private.utf16_length(tag) not between 1 and 24
      or tag ~ '[[:cntrl:]]' or exists (
        select 1 from unnest(clean_tags) t where lower(t) = lower(tag)
      ) then
      raise invalid_parameter_value using message = 'Invalid or duplicate tag';
    end if;
    clean_tags := array_append(clean_tags, tag);
  end loop;

  -- The row lock serializes concurrent requests by this account. Store at most
  -- 20 timestamps, including duplicate submissions, in a rolling 60s window.
  insert into video_tags_private.publish_limits (user_id)
    values (actor) on conflict (user_id) do nothing;
  select attempts into recent from video_tags_private.publish_limits
    where user_id = actor for update;
  started := clock_timestamp();
  recent := array(select t from unnest(recent) t where t > started - interval '60 seconds');
  if cardinality(recent) >= 20 then
    raise sqlstate 'PT429' using message = 'Publishing too frequently';
  end if;
  update video_tags_private.publish_limits
    set attempts = array_append(recent, started) where user_id = actor;

  -- Keep the original publisher and metadata even on a concurrent duplicate.
  insert into public.videos (platform, external_id, title, creator, catalog_tags, thumbnail_url)
    values (p_platform, p_external_id, p_title, p_creator, clean_tags, nullif(p_image, ''))
    on conflict (platform, external_id) do nothing
    returning id into new_id;
  if new_id is null then
    if exists (
      select 1 from public.videos
      where platform = p_platform and external_id = p_external_id and removed_at is not null
    ) then
      raise sqlstate 'PT410' using message = 'This work was removed';
    end if;
    return false;
  end if;
  insert into video_tags_private.publishers (video_id, user_id) values (new_id, actor);
  return true;
end;
$$;

create function public.remove_work(p_work_id text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not video_tags_private.is_admin() then
    raise insufficient_privilege using message = 'Administrator access required';
  end if;
  if p_work_id ~ '^demo-[1-6]$' then
    insert into video_tags_private.removed_samples (work_id) values (p_work_id)
      on conflict (work_id) do nothing;
  elsif p_work_id collate "C" ~ '^(youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$' then
    update public.videos
      set removed_at = coalesce(removed_at, now())
      where platform = split_part(p_work_id, '-', 1)
        and external_id = substr(p_work_id, strpos(p_work_id, '-') + 1);
    if not found then
      raise sqlstate 'PT404' using message = 'Unknown work';
    end if;
  else
    raise invalid_parameter_value using message = 'Invalid work ID';
  end if;
end;
$$;

revoke all on function public.read_catalog(integer, integer), public.catalog_admin(),
  public.publish_work(text, text, text, text, text[], text), public.remove_work(text)
  from public, anon, authenticated, service_role;
grant execute on function public.read_catalog(integer, integer), public.catalog_admin()
  to anon, authenticated;
grant execute on function public.publish_work(text, text, text, text, text[], text), public.remove_work(text)
  to authenticated;
