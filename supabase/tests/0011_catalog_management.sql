-- Isolated database after all migrations. Includes scheduler / worker exercises.
begin;
insert into auth.users(id) values
  ('aa110000-0000-4000-8000-000000000001'),
  ('aa110000-0000-4000-8000-000000000002');
update public.profiles set is_admin = true where id = 'aa110000-0000-4000-8000-000000000001';
insert into public.channels(id, platform, external_id, title, last_checked_at) values
  ('cc110000-0000-4000-8000-000000000001', 'bilibili', '18001101', '普通关注', now() - interval '2 days'),
  ('cc110000-0000-4000-8000-000000000002', 'bilibili', '18001102', '已授权频道', now() - interval '2 days');
-- Simulate a non-admin's outstanding work at upgrade, including a live lease.
insert into video_tags_private.channel_imports(id, user_id, kind, platform, channel, status, cursor_token)
  values ('bb110000-0000-4000-8000-000000000001', 'aa110000-0000-4000-8000-000000000002',
    'import', 'bilibili', '18001101', 'queued', 'saved-page'),
  ('bb110000-0000-4000-8000-000000000002', 'aa110000-0000-4000-8000-000000000002',
    'watch', 'bilibili', '18001101', 'retry', null);
insert into video_tags_private.channel_imports(id, user_id, kind, platform, channel, status, lease, lease_until)
  values ('bb110000-0000-4000-8000-000000000003', 'aa110000-0000-4000-8000-000000000002',
    'import', 'bilibili', '18001101', 'running', 'de110000-0000-4000-8000-000000000001', now() + interval '1 minute');

set local role anon;
do $$
begin
  if has_function_privilege(current_user, 'public.remove_works(text[],uuid)', 'EXECUTE')
    or has_function_privilege(current_user, 'public.list_catalog_channels(integer,integer)', 'EXECUTE')
    or has_function_privilege(current_user, 'public.start_channel_import(text,text,boolean)', 'EXECUTE')
    then raise exception 'Anonymous management access'; end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa110000-0000-4000-8000-000000000002';
do $$
declare
  mode boolean;
  action text;
begin
  foreach mode in array array[false, true] loop
    begin
      perform public.start_channel_import('youtube', '@Example', mode);
      raise exception 'Non-admin queued import or watch-only task';
    exception when insufficient_privilege then null; end;
  end loop;
  foreach action in array array['cancel', 'retry'] loop
    begin
      perform public.control_channel_import('bb110000-0000-4000-8000-000000000001', action);
      raise exception 'Non-admin could control old task';
    exception when insufficient_privilege then null; end;
  end loop;
  if exists (select 1 from public.list_channel_imports()) then raise exception 'Old queue visible'; end if;
  begin
    perform video_tags_private.start_channel_import('youtube', '@Example');
    raise exception 'Original start function still callable';
  exception when insufficient_privilege then null; end;
  begin
    perform video_tags_private.control_channel_import('bb110000-0000-4000-8000-000000000001','retry');
    raise exception 'Original control function still callable';
  exception when insufficient_privilege then null; end;
  begin
    perform public.remove_works(array['demo-1'], auth.uid());
    raise exception 'Non-admin removed public works';
  exception when insufficient_privilege then null; end;
  begin
    perform public.list_catalog_channels(0, 500);
    raise exception 'Non-admin used management RPC';
  exception when insufficient_privilege then null; end;
  -- An individual link is still allowed. Do not disable personal follows.
  perform public.publish_work('youtube', 'A11_single1', '单独添加', '作者', '{}');
  perform public.follow_channel('cc110000-0000-4000-8000-000000000001', true);
  perform public.follow_channel('cc110000-0000-4000-8000-000000000002', true);
  perform public.read_channel_updates(null);
  if (select count(*) from public.follows) <> 2 then raise exception 'Lost ordinary follows'; end if;
end $$;
set local role service_role;
do $$
begin
  if public.finish_channel_page('bb110000-0000-4000-8000-000000000003',
      'de110000-0000-4000-8000-000000000001', '{}')
    then raise exception 'Non-admin lease accepted a page'; end if;
  if public.claim_channel_import() is not null then raise exception 'Claimed unauthorized task'; end if;
end $$;
reset role;
select video_tags_private.queue_due_channels();
do $$
begin
  if (select count(*) from video_tags_private.channel_imports
      where status = 'cancelled' and lease is null and error = 'admin_required') <> 3
    or not exists (select 1 from video_tags_private.channel_imports where cursor_token = 'saved-page')
    or (select count(*) from video_tags_private.channel_imports where kind = 'poll') <> 2
    then raise exception 'Unauthorized tasks active, progress deleted, or private checks missing'; end if;
end $$;

-- A prior import cannot sponsor a poll after the last follower leaves.
insert into video_tags_private.channel_imports(user_id, kind, platform, channel, status, channel_id)
  values ('aa110000-0000-4000-8000-000000000001', 'import', 'bilibili', '18001102', 'completed',
          'cc110000-0000-4000-8000-000000000002');
select video_tags_private.queue_due_channels();
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if job->>'mode' is distinct from 'poll' then raise exception 'Private poll not scheduled'; end if;
  update public.profiles set is_admin = false where id = 'aa110000-0000-4000-8000-000000000001';
  perform public.follow_channel('cc110000-0000-4000-8000-000000000001',false);
  perform public.follow_channel('cc110000-0000-4000-8000-000000000002',false);
  if public.finish_channel_page((job->>'id')::uuid, (job->>'lease')::uuid, '{}')
    then raise exception 'Unfollowed poll accepted a page'; end if;
  perform video_tags_private.cancel_unmanaged_imports();
  if exists (select 1 from video_tags_private.channel_imports where kind = 'poll' and status <> 'cancelled')
    then raise exception 'Queued poll outlived last follower'; end if;
  perform public.follow_channel('cc110000-0000-4000-8000-000000000001',true);
  perform public.follow_channel('cc110000-0000-4000-8000-000000000002',true);
  update public.profiles set is_admin = true where id = 'aa110000-0000-4000-8000-000000000001';
  update video_tags_private.channel_imports set claimed_at = null;
end $$;
set local role authenticated;
set local request.jwt.claim.sub = 'aa110000-0000-4000-8000-000000000001';
select public.start_channel_import('youtube', '@Managed');
reset role;
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if job->>'channel' is distinct from '@Managed' then raise exception 'Admin could not import'; end if;
  update public.profiles set is_admin = false where id = 'aa110000-0000-4000-8000-000000000001';
  perform public.fail_channel_import((job->>'id')::uuid, (job->>'lease')::uuid, 'temporary', true);
  if not exists (select 1 from video_tags_private.channel_imports where id = (job->>'id')::uuid
      and status = 'cancelled' and error = 'admin_required')
    then raise exception 'An unauthorized failure progressed to retry'; end if;
  update public.profiles set is_admin = true where id = 'aa110000-0000-4000-8000-000000000001';
end $$;

-- Use 10,000 distinct IDs, including a hyphen inside the YouTube ID.
insert into public.channels(id, platform, external_id, title)
  values ('cc110000-0000-4000-8000-000000000003', 'youtube', 'UC0123456789012345678901', '示例频道');
insert into public.videos(platform, external_id, title, channel_id)
  select 'youtube', 'A11-' || lpad(i::text, 7, '0'), 'Title ' || i, 'cc110000-0000-4000-8000-000000000003'
  from generate_series(1, 10000) i;
insert into public.videos(platform, external_id, title) values ('bilibili', 'BV100000Test', 'B站');
set local role authenticated;
do $$
declare
  selected text[] := array(select 'youtube-A11-' || lpad(i::text, 7, '0') from generate_series(1, 10000) i);
  example text := selected[1];
  invalid text[];
begin
  if (select count(*) from public.list_catalog_channels(0, 500)) <> 500
    or not exists (select 1 from public.list_catalog_channels(500, 1)
      where work_id = selected[501] and channel_id = 'youtube-UC0123456789012345678901' and channel_name = '示例频道')
    then raise exception 'Unstable channel paging'; end if;
  begin
    perform public.remove_works(array[example], 'aa110000-0000-4000-8000-000000000002');
    raise exception 'Stale account removed works';
  exception when sqlstate 'PT409' then null; end;
  for invalid in select * from (values
    (null::text[]), ('{}'::text[]), (array[example, null]), (array[example, example]),
    (array['demo-7']), (array['youtube-']), (array['invalid']), (array[[example]]),
    (selected || array['demo-1'])
  ) bad(ids) loop
    begin
      perform public.remove_works(invalid, auth.uid());
      raise exception 'Invalid selection accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  begin
    perform public.remove_works(array['demo-1', example, 'youtube-A11-9999999'], auth.uid());
    raise exception 'Unknown ID silently ignored';
  exception when sqlstate 'PT404' then null; end;
  if public.remove_works(selected, auth.uid()) <> 10000 then raise exception 'Large batch or rollback failed'; end if;
  if public.remove_works(array[example, 'demo-1', 'bilibili-BV100000Test'], auth.uid()) <> 2
    then raise exception 'Incorrect mixed selection count'; end if;
  if public.remove_works(array[example, 'demo-1'], auth.uid()) <> 0
    then raise exception 'Incorrect repeated selection count'; end if;
  if exists(select 1 from public.list_catalog_channels(0,500))
    or not exists (select 1 from public.read_catalog(0, 500) where work_id = 'youtube-A11_single1')
    or exists (select 1 from public.read_catalog(0, 500) where work_id in ('demo-1', 'bilibili-BV100000Test'))
    then raise exception 'Removed work visible or unselected work hidden'; end if;
  begin
    perform public.publish_work('youtube', 'A11-0000001', 'Returned', 'Creator', '{}');
    raise exception 'Removed video restored';
  exception when sqlstate 'PT410' then null; end;
end $$;
reset role;
do $$
begin
  if (select count(*) from public.videos where removed_at is not null) <> 10001
     or (select count(*) from public.follows) <> 2
    then raise exception 'Expected tombstones and intact follows'; end if;
end $$;

select '1..1';
select 'ok 1 - managed imports, guarded polling, lease revocation, exact batch removal and rollback';
rollback;
