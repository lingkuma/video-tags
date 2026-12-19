-- Run on a local database after migrations 0001 through 0004.
begin;

-- Replaying the same random stream forces a collision on the first attempt.
select setseed(0.37);
insert into auth.users (id) values ('d0040000-0000-0000-0000-000000000001');
select setseed(0.37);
insert into auth.users (id) values ('d0040000-0000-0000-0000-000000000002');

do $$
begin
  if 2 <> (
    select count(distinct display_name) from public.profiles p
    join video_tags_private.nickname_reservations r on r.nickname = p.display_name
    where p.id in ('d0040000-0000-0000-0000-000000000001', 'd0040000-0000-0000-0000-000000000002')
      and p.display_name collate "C" ~ '^....·[0-9]{4}$'
  ) then raise exception 'Expected two unique, reserved nicknames'; end if;
  if video_tags_private.visible_nickname('private@example.org') is not null
    or video_tags_private.visible_nickname('id d0040000-0000-0000-0000-000000000001') is not null
    or video_tags_private.visible_nickname('旧昵称') is distinct from '旧昵称' then
    raise exception 'Legacy nickname handling failed';
  end if;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0040000-0000-0000-0000-000000000001';
do $$
declare
  cover constant text := 'https://i2.hdslb.com/bfs/archive/1234.webp';
  nickname text := public.my_nickname();
  entry record;
begin
  if nickname is null then raise exception 'Missing own nickname'; end if;
  if not public.publish_work('bilibili', 'BV17x411w7KC', '测试', '原作者', '{}', cover) then
    raise exception 'Expected a new work';
  end if;
  select * into strict entry from public.read_catalog(0, 500) where work_id = 'bilibili-BV17x411w7KC';
  if entry.uploader is distinct from nickname or entry.mine is not true
    or entry.creator <> '原作者' or entry.image is distinct from cover then
    raise exception 'Uploader, author, thumbnail or ownership mismatch';
  end if;
  begin
    update public.profiles set display_name = '冒名';
    raise exception 'Direct profile changes should be forbidden';
  exception when insufficient_privilege then null;
  end;
  begin
    perform id from public.profiles;
    raise exception 'Direct profile IDs should be private';
  exception when insufficient_privilege then null;
  end;
  begin
    perform video_tags_private.reserve_nickname();
    raise exception 'Only internal profile creation should reserve names';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local request.jwt.claim.sub = 'd0040000-0000-0000-0000-000000000002';
do $$
begin
  if not exists (
    select 1 from public.read_catalog(0, 500)
    where work_id = 'bilibili-BV17x411w7KC' and mine is false and uploader <> public.my_nickname()
  ) then raise exception 'Account must see distinct uploader, not ownership'; end if;
end;
$$;

set local role anon;
set local request.jwt.claim.sub = '';
do $$
declare
  entry record;
begin
  select * into strict entry from public.read_catalog(0, 500) where work_id = 'bilibili-BV17x411w7KC';
  if entry.mine is not false or entry.uploader is null
    or to_jsonb(entry)::text ~ 'd0040000-|@'
    or coalesce(to_jsonb(entry)->'tag_details', '[]'::jsonb) <> '[]'::jsonb
    or coalesce(to_jsonb(entry)->>'note','') <> ''
    or to_jsonb(entry) - array['work_id','title','creator','tags','mine','uploader','image','tag_details','note'] <> '{}'::jsonb then
    raise exception 'Anonymous view missing attribution or revealing identity';
  end if;
  if exists (
    select 1 from public.read_catalog(0, 500)
    where work_id like 'demo-%' and (uploader is not null or mine or image is distinct from '')
  ) then raise exception 'Sample entries should not have an uploader or thumbnail'; end if;
  begin
    perform public.my_nickname();
    raise exception 'Anonymous callers should not have a profile endpoint';
  exception when insufficient_privilege then null;
  end;
  begin
    perform id from public.profiles;
    raise exception 'Anonymous callers should not see user IDs';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
delete from auth.users where id = 'd0040000-0000-0000-0000-000000000001';
do $$
begin
  if not exists (
    select 1 from public.read_catalog(0, 500)
    where work_id = 'bilibili-BV17x411w7KC' and mine is false and uploader is null
  ) then raise exception 'After account deletion, retain the work without attribution'; end if;
end;
$$;

select '1..1';
select 'ok 1 - unique nicknames, uploader visibility, ownership and thumbnails';
rollback;
