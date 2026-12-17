-- Public attribution now goes through read_catalog. Remove both the RLS
-- policies and the column grants from 0001, including the profile UUID.
revoke all on public.profiles from public, anon, authenticated;
drop policy profiles_read on public.profiles;
drop policy profiles_update_own on public.profiles;

-- Keep reservations separate so even duplicate legacy names can be preserved.
-- Only reserve names in the generated namespace. No account IDs are stored here.
create table video_tags_private.nickname_reservations (nickname text primary key);
alter table video_tags_private.nickname_reservations enable row level security;
revoke all on video_tags_private.nickname_reservations from public, anon, authenticated, service_role;

insert into video_tags_private.nickname_reservations (nickname)
  select distinct btrim(display_name) from public.profiles
  where btrim(display_name) collate "C" ~ '^....·[0-9]{4}$';

create function video_tags_private.reserve_nickname()
returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  places constant text[] := array[
    '松林','星河','云海','暮山','夏夜','溪谷','青湖','南风',
    '海岛','月湾','竹林','雪原','花田','秋水','春山','晴空'
  ];
  animals constant text[] := array[
    '海獭','松鼠','白鹿','灰鲸','小熊','飞鱼','山雀','雪豹',
    '水獭','小猫','刺猬','海豚','小兔','熊猫','白鹭','小象'
  ];
  candidate text;
begin
  for attempt in 1..64 loop
    candidate := places[1 + floor(random() * cardinality(places))::integer]
      || animals[1 + floor(random() * cardinality(animals))::integer]
      || '·' || lpad(floor(random() * 10000)::integer::text, 4, '0');
    -- Reserve atomically, including when signups run concurrently.
    insert into video_tags_private.nickname_reservations (nickname) values (candidate)
      on conflict (nickname) do nothing;
    if found then return candidate; end if;
  end loop;
  raise exception 'Could not reserve a nickname';
end;
$$;
revoke all on function video_tags_private.reserve_nickname() from public, anon, authenticated, service_role;

-- The existing auth.users trigger in 0001 inserts only profiles.id. Defaults
-- also apply to missing profiles repaired during the backfill.
alter table public.profiles alter column display_name set default video_tags_private.reserve_nickname();
insert into public.profiles (id)
  select u.id from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)
  on conflict (id) do nothing;
update public.profiles set display_name = default
  where display_name is null or display_name ~ '^[[:space:]　]*$';
alter table public.profiles alter column display_name set not null;

-- Older versions allowed arbitrary display names. Do not republish a legacy
-- email or user UUID as attribution. Leave the original value intact in storage.
create function video_tags_private.visible_nickname(nickname text)
returns text
language sql immutable strict
set search_path = ''
as $$
  select case when nickname collate "C" !~* '@|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
              then nickname end;
$$;
revoke all on function video_tags_private.visible_nickname(text) from public, anon, authenticated, service_role;

create function public.my_nickname()
returns text
language sql stable security definer
set search_path = ''
as $$
  select video_tags_private.visible_nickname(p.display_name)
  from public.profiles p where p.id = (select auth.uid());
$$;
revoke all on function public.my_nickname() from public, anon, authenticated, service_role;
grant execute on function public.my_nickname() to authenticated;

-- PostgreSQL requires recreating the function to append output columns.
drop function public.read_catalog(integer, integer);
create function public.read_catalog(p_offset integer, p_limit integer)
returns table (work_id text, title text, creator text, tags text[], mine boolean, uploader text, image text)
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
    select works.work_id, works.title, works.creator, works.tags, works.mine,
           video_tags_private.visible_nickname(works.display_name), works.image
    from (
      select v.platform || '-' || v.external_id as work_id,
             coalesce(nullif(v.title, ''), v.external_id) as title,
             v.creator, v.catalog_tags as tags,
             coalesce(p.user_id = actor, false) as mine,
             profile.display_name, coalesce(v.thumbnail_url, '') as image,
             v.created_at, v.id, 0 as sample_number
      from public.videos v
      left join video_tags_private.publishers p on p.video_id = v.id
      left join public.profiles profile on profile.id = p.user_id
      where v.removed_at is null
        and ((v.platform = 'youtube' and v.external_id collate "C" ~ '^[A-Za-z0-9_-]{11}$')
          or (v.platform = 'bilibili' and v.external_id collate "C" ~ '^BV[A-Za-z0-9]{10}$'))
      union all
      select 'demo-' || n, '', '', '{}'::text[], false, null::text, '', '-infinity'::timestamptz, null::uuid, n
      from generate_series(1, 6) n
      where not exists (
        select 1 from video_tags_private.removed_samples s where s.work_id = 'demo-' || n
      )
    ) works
    order by works.created_at desc, works.id desc nulls last, works.sample_number
    limit p_limit offset p_offset;
end;
$$;
revoke all on function public.read_catalog(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.read_catalog(integer, integer) to anon, authenticated;
