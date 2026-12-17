-- On a fresh local database, run after 0001, 0002 and 0003.
begin;

insert into auth.users (id) values
  ('d0030000-0000-0000-0000-000000000001'),
  ('d0030000-0000-0000-0000-000000000002'),
  ('d0030000-0000-0000-0000-000000000003');
update public.profiles set is_admin = true where id = 'd0030000-0000-0000-0000-000000000003';

set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  if public.catalog_admin() or
    array(select work_id from public.read_catalog(0, 10)) is distinct from
    array['demo-1', 'demo-2', 'demo-3', 'demo-4', 'demo-5', 'demo-6'] then
    raise exception 'Expected six public samples and no administrator access';
  end if;
  begin
    perform public.read_catalog(0, 501);
    raise exception 'Page size must be bounded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.publish_work('youtube', 'a-b_1970ABC', 'Title', '', '{}');
    raise exception 'Anonymous accounts cannot publish';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.remove_work('demo-1');
    raise exception 'Anonymous accounts cannot remove works';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0030000-0000-0000-0000-000000000001';
do $$
declare
  input_tags text[];
  image_url text;
  entry record;
begin
  if public.catalog_admin() then raise exception 'Unexpected administrator'; end if;
  begin
    perform public.publish_work('youtube', 'a-b_1970ABC', repeat('😀', 61), '', '{}');
    raise exception 'Invalid surrogate pair length';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.publish_work('youtube', 'a-b_1970ABC', U&'\3000\00A0', '', '{}');
    raise exception 'Expected a non-blank title';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.publish_work('youtube', 'a-b_1970ABC', 'Title', repeat('a', 121), '{}');
    raise exception 'Expected a maximum creator length';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.publish_work('bilibili', 'a-b_1970ABC', 'Title', '', '{}');
    raise exception 'Invalid platform/ID pair';
  exception when invalid_parameter_value then null;
  end;
  for input_tags in
    select * from (values
      (array['a', 'Ａ']), (array[' ']), (array[null]::text[]), (array[repeat('x',25)]),
      (array[['a','b']]), (array_fill('a'::text, array[21]))
    ) as cases(invalid)
  loop
    begin
      perform public.publish_work('youtube', 'a-b_1970ABC', 'Title', '', input_tags);
      raise exception 'Invalid tags accepted: %', input_tags;
    exception when invalid_parameter_value then null;
    end;
  end loop;

  begin
    perform public.publish_work('youtube', 'a-b_1970ABC', 'Title', '', '{}', 'https://i1.hdslb.com/bfs/cover.jpg');
    raise exception 'YouTube covers must not be supplied by the client';
  exception when invalid_parameter_value then null;
  end;
  foreach image_url in array array[
    null, 'http://i1.hdslb.com/bfs/cover.jpg', 'https://i1.hdslb.com.example/bfs/cover.jpg',
    'https://i1.hdslb.com/bfs/../cover.jpg', 'https://i1.hdslb.com/bfs/cover.jpg?query=1',
    'https://i1.hdslb.com/bfs/cover.svg', 'https://i1.hdslb.com/bfs/' || repeat('a', 180) || '.jpg'
  ] loop
    begin
      perform public.publish_work('bilibili', 'BV17x411w7KC', 'Title', '', '{}', image_url);
      raise exception 'Accepted an invalid image: %', image_url;
    exception when invalid_parameter_value then null;
    end;
  end loop;
  if public.publish_work('youtube', 'a-b_1970ABC', '  Title ', ' 作者 ', array[' Ａ ', '音乐'])
    is distinct from true then raise exception 'First publication should succeed'; end if;
  select * into strict entry from public.read_catalog(0, 1);
  if entry.work_id <> 'youtube-a-b_1970ABC' or entry.title <> 'Title' or entry.creator <> '作者'
    or entry.tags <> array['A','音乐'] or entry.mine is not true then
    raise exception 'Publisher should see their own normalized work';
  end if;
  begin
    perform public.remove_work('youtube-a-b_1970ABC');
    raise exception 'Even the publisher cannot remove a work';
  exception when insufficient_privilege then null;
  end;
  begin
    perform user_id from video_tags_private.publishers;
    raise exception 'Publisher IDs must remain private';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.videos set title = 'changed';
    raise exception 'No direct catalogue writes';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local request.jwt.claim.sub = 'd0030000-0000-0000-0000-000000000002';
do $$
begin
  if public.publish_work('youtube', 'a-b_1970ABC', 'Changed', 'Other', '{}') is distinct from false then
    raise exception 'Duplicate work should return false';
  end if;
  if not exists (
    select 1 from public.read_catalog(0, 1)
    where work_id = 'youtube-a-b_1970ABC' and title = 'Title' and creator = '作者' and mine = false
  ) then raise exception 'Duplicate must not transfer ownership or change content'; end if;
  if not public.publish_work('bilibili', 'BV17x411w7KC', repeat('😀', 60), '', '{}',
    'https://i2.hdslb.com/bfs/archive/cover_1-x.webp') then
    raise exception 'Expected a valid second platform';
  end if;
  if not exists (select 1 from public.videos where external_id = 'BV17x411w7KC'
      and thumbnail_url = 'https://i2.hdslb.com/bfs/archive/cover_1-x.webp') then
    raise exception 'The Bilibili cover was not saved';
  end if;
  if array(select work_id from public.read_catalog(0, 2))
    || array(select work_id from public.read_catalog(2, 6))
    is distinct from array(select work_id from public.read_catalog(0, 8)) then
    raise exception 'Paging must be deterministic even when timestamps are equal';
  end if;
  for i in 3..20 loop
    perform public.publish_work('youtube', 'a-b_1970ABC', 'Duplicate', '', '{}');
  end loop;
  begin
    perform public.publish_work('youtube', 'a-b_1970ABC', 'Duplicate', '', '{}');
    raise exception 'Publish rate limit was not enforced';
  exception when sqlstate 'PT429' then null;
  end;
end;
$$;

reset role;
update video_tags_private.publish_limits set attempts = array[now() - interval '61 seconds']
where user_id = 'd0030000-0000-0000-0000-000000000002';
set local role authenticated;
do $$
begin
  perform public.publish_work('youtube', 'a-b_1970ABC', 'Expired window', '', '{}');
end;
$$;

set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  if (select count(*) from public.read_catalog(0, 500) where mine is false) <> 8 then
    raise exception 'Every visitor must see both published works and all six samples';
  end if;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0030000-0000-0000-0000-000000000003';
do $$
begin
  if not public.catalog_admin() then raise exception 'Server-side administrator role not recognized'; end if;
  perform public.remove_work('demo-3');
  perform public.remove_work('demo-3');
  perform public.remove_work('youtube-a-b_1970ABC');
  if exists (select 1 from public.videos where external_id = 'a-b_1970ABC') then
    raise exception 'Authenticated base table read leaked a removed work';
  end if;
end;
$$;

set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  if exists (select 1 from public.videos where external_id = 'a-b_1970ABC')
    or array(select work_id from public.read_catalog(0, 500)) is distinct from
       array['bilibili-BV17x411w7KC','demo-1','demo-2','demo-4','demo-5','demo-6'] then
    raise exception 'Anonymous read leaked a removed work or missing a visible work';
  end if;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0030000-0000-0000-0000-000000000001';
do $$
begin
  begin
    perform public.publish_work('youtube', 'a-b_1970ABC', 'Repost', '', '{}');
    raise exception 'A removed work cannot be republished';
  exception when sqlstate 'PT410' then null;
  end;
end;
$$;

reset role;
do $$
begin
  if not exists (
    select 1 from public.videos where external_id = 'a-b_1970ABC' and removed_at is not null
  ) then raise exception 'Removed work must remain stored'; end if;
end;
$$;

select '1..1';
select 'ok 1 - catalogue publication, identity, privacy, limits and soft removal';
rollback;
