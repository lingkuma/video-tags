-- Run in an isolated test database after migrations 0001..0005.
begin;

insert into auth.users (id) values
  ('d0050000-0000-0000-0000-000000000001'),
  ('d0050000-0000-0000-0000-000000000002');
update public.profiles set is_admin = true where id = 'd0050000-0000-0000-0000-000000000001';

set local role authenticated;
set local request.jwt.claim.sub = 'd0050000-0000-0000-0000-000000000001';
do $$
declare
  work constant text := 'youtube-a-b_1970ABC';
  bad text;
  private_id uuid;
begin
  perform public.publish_work('youtube', 'a-b_1970ABC', 'Title', '', array['B', '音乐']);
  insert into public.tags(name, scope, owner_id)
    values ('仅自己可见', 'private', auth.uid()) returning id into private_id;
  insert into public.taggings(tag_id, target_type, target_id, user_id)
    select private_id, 'video', id, auth.uid() from public.videos where external_id = 'a-b_1970ABC';

  foreach bad in array array[null, '　', repeat('😀', 13), E'bad\ntag'] loop
    begin
      perform public.set_work_tag(work, bad, true);
      raise exception 'Expected invalid tag to fail';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.set_work_tag('demo-1', 'B', true);
    raise exception 'Expected sample to fail';
  exception when invalid_parameter_value then null;
  end;
  perform public.set_work_tag(work, ' ｂ ', true);
  perform public.set_work_tag(work, '散步', true);
  perform public.set_work_tag(work, '散步', true);
  if not exists (
    select 1 from public.read_catalog(0, 500) where work_id = work
    and tags = array['B', '音乐', '散步']
    and tag_details = '[{"name":"B","count":1,"mine":true},{"name":"音乐","count":1,"mine":true},{"name":"散步","count":1,"mine":true}]'::jsonb
  ) then raise exception 'Publisher labels, order or private exclusion incorrect'; end if;
end;
$$;

set local request.jwt.claim.sub = 'd0050000-0000-0000-0000-000000000002';
do $$
declare
  work constant text := 'youtube-a-b_1970ABC';
begin
  perform public.set_work_tag(work, '音乐', false);
  perform public.set_work_tag(work, '散步', false);
  perform public.set_work_tag(work, 'Ｂ', true);
  perform public.set_work_tag(work, 'b', true);
  if not exists (
    select 1 from public.read_catalog(0, 500) where work_id = work
    and tags = array['B', '音乐', '散步'] and mine is false
    and tag_details = '[{"name":"B","count":2,"mine":true},{"name":"音乐","count":1,"mine":false},{"name":"散步","count":1,"mine":false}]'::jsonb
  ) then raise exception 'One user changed another user’s tags or counted twice'; end if;
end;
$$;

set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  if not exists (
    select 1 from public.read_catalog(0, 500) where work_id = 'youtube-a-b_1970ABC'
    and tag_details = '[{"name":"B","count":2,"mine":false},{"name":"音乐","count":1,"mine":false},{"name":"散步","count":1,"mine":false}]'::jsonb
  ) then raise exception 'Wrong anonymous counts or unexpected private data'; end if;
  begin
    perform public.set_work_tag('youtube-a-b_1970ABC', 'new', true);
    raise exception 'Anonymous write accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0050000-0000-0000-0000-000000000001';
do $$
declare
  work constant text := 'youtube-a-b_1970ABC';
begin
  perform public.set_work_tag(work, 'B', false);
  perform public.set_work_tag(work, '散步', false);
  perform public.set_work_tag(work, '散步', false);
  if not exists (
    select 1 from public.read_catalog(0, 500) where work_id = work
    and tag_details = '[{"name":"音乐","count":1,"mine":true},{"name":"B","count":1,"mine":false}]'::jsonb
  ) then raise exception 'Publisher removal lost another user’s assignment'; end if;

  for i in 1..18 loop
    perform public.set_work_tag(work, 'label-' || i, true);
  end loop;
  perform public.set_work_tag(work, 'b', true);
  begin
    perform public.set_work_tag(work, 'overflow', true);
    raise exception '21st distinct public tag accepted';
  exception when invalid_parameter_value then null;
  end;
  if not exists (
    select 1 from public.read_catalog(0, 500) where work_id = work
    and cardinality(tags) = 20 and jsonb_array_length(tag_details) = 20
    and tag_details @> '[{"name":"B","count":2,"mine":true}]'::jsonb
  ) then raise exception 'Existing label cannot be shared at cap'; end if;

  perform public.remove_work(work);
  begin
    perform public.set_work_tag(work, 'B', false);
    raise exception 'Tag change on removed work accepted';
  exception when sqlstate 'PT410' then null;
  end;
end;
$$;

reset role;
select '1..1';
select 'ok 1 - public work tag attribution, privacy, removal, and limits';
rollback;
