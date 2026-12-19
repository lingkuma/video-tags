-- Run in an isolated database after all migrations.
begin;
insert into auth.users(id) values
  ('d0070000-0000-0000-0000-000000000001'),
  ('d0070000-0000-0000-0000-000000000002');
-- Two ordinary followers share one private poll, with independent receipts.
insert into public.channels(id,platform,external_id,title) values
  ('c0070000-0000-0000-0000-000000000001','bilibili','12345','作者'),
  ('c0070000-0000-0000-0000-000000000002','bilibili','54321','未关注');

set local role anon;
do $$
begin
  if jsonb_array_length(public.channel_feed()->'channels') <> 2 then
    raise exception 'Anonymous visitor cannot discover channels';
  end if;
  begin
    perform public.follow_channel('c0070000-0000-0000-0000-000000000001',true);
    raise exception 'Anonymous follow accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
set local role authenticated;
set local request.jwt.claim.sub = 'd0070000-0000-0000-0000-000000000001';
select public.follow_channel('c0070000-0000-0000-0000-000000000001',true);
select public.follow_channel('c0070000-0000-0000-0000-000000000001',true);
do $$
begin
  begin
    perform video_tags_private.queue_due_channels();
    raise exception 'User scheduled a poll';
  exception when insufficient_privilege then null;
  end;
end;
$$;
set local request.jwt.claim.sub = 'd0070000-0000-0000-0000-000000000002';
select public.follow_channel('c0070000-0000-0000-0000-000000000001',true);
reset role;
select video_tags_private.queue_due_channels();
select video_tags_private.queue_due_channels();
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if (select count(*) from video_tags_private.channel_imports) <> 1
    or job->>'channel' is distinct from '12345' or job->>'mode' is distinct from 'poll'
    or job->>'name' is distinct from '作者' or job->>'since' is null then
    raise exception 'Scheduler failed to deduplicate followers';
  end if;
  perform public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,
    '{"channelId":"12345","name":"作者","total":100,"next":"older","skipped":0,"items":[
      {"id":"BV17x411w7KC","title":"基线","creator":"作者","image":""}]}');
  perform video_tags_private.queue_due_channels();
  if exists (select 1 from video_tags_private.channel_events)
    or exists (select 1 from public.videos)
    or exists (select 1 from video_tags_private.channel_imports where status <> 'completed')
    then raise exception 'First scan sent a badge or continued into history'; end if;
end;
$$;

-- Move time forward without relying on test sleeps or external requests.
update public.follows set created_at = now() - interval '90 minutes';
update public.channels set last_checked_at = now() - interval '2 hours';
update video_tags_private.channel_imports set updated_at = now() - interval '2 hours';
select video_tags_private.queue_due_channels();
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if job is null then raise exception 'Due check not queued'; end if;
  perform public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,
    jsonb_build_object('channelId','12345','name','作者','total',4,'next','page2','skipped',0,
      'items',jsonb_build_array(
        jsonb_build_object('id','BV17x411w7KD','title','更新一','creator','作者','image','',
                           'publishedAt',now() - interval '1 minute'),
        jsonb_build_object('id','BV17x411w7KE','title','更新二','creator','作者','image','',
                           'publishedAt',now() - interval '2 minutes')
      )));
  if not exists (select 1 from video_tags_private.channel_imports where status='queued'
      and cursor_token = 'page2') then raise exception 'All-new page did not continue'; end if;
  update video_tags_private.channel_imports set claimed_at = null, next_run_at = now();
  job := public.claim_channel_import();
  perform public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,
    '{"channelId":"12345","name":"作者","total":100,"next":"older","skipped":0,"items":[
      {"id":"BV17x411w7KC","title":"基线","creator":"作者","image":""},
      {"id":"BV17x411w7KG","title":"远古视频","creator":"作者","image":""}]}');
  if exists (select 1 from video_tags_private.channel_imports where status <> 'completed')
    or exists (select 1 from public.videos)
    or exists (select 1 from video_tags_private.publishers)
    then raise exception 'Poll impersonated a follower or failed to stop'; end if;
end;
$$;

set local role authenticated;
do $$
declare
  feed jsonb := public.channel_feed();
begin
  if jsonb_array_length(feed->'updates') <> 2
      or not (feed->'updates' @> '[{"work_id":"bilibili-BV17x411w7KD","unread":true,"title":"更新一","creator":"作者","image":""}]')
      or (feed#>>'{updates,0,published_at}')::timestamptz is distinct from now() - interval '1 minute'
      or exists (select 1 from public.list_channel_imports()) then
    raise exception 'Bad unread count or user task leakage: %', feed;
  end if;
  perform public.read_channel_updates('bilibili-BV17x411w7KD');
  perform public.read_channel_updates('bilibili-BV17x411w7KD');
  if not (public.channel_feed()->'updates' @>
    '[{"work_id":"bilibili-BV17x411w7KD","unread":false},{"work_id":"bilibili-BV17x411w7KE","unread":true}]')
    then raise exception 'Reading one work changed another'; end if;
end;
$$;
set local request.jwt.claim.sub = 'd0070000-0000-0000-0000-000000000001';
do $$
begin
  if public.channel_feed()->'updates' @> '[{"unread":false}]' then
    raise exception 'One person read another person’s updates';
  end if;
  perform public.read_channel_updates(null);
  if public.channel_feed()->'updates' @> '[{"unread":true}]' then
    raise exception 'Mark all did not clear unread';
  end if;
  perform public.follow_channel('c0070000-0000-0000-0000-000000000001',false);
  if public.channel_feed()->'updates' <> '[]'::jsonb then
    raise exception 'Unfollowing left old updates visible';
  end if;
  perform public.follow_channel('c0070000-0000-0000-0000-000000000001',true);
  if public.channel_feed()->'updates' <> '[]'::jsonb then
    raise exception 'Re-following showed a previous subscription’s updates';
  end if;
end;
$$;
reset role;
-- Simulate a later, independent public post and moderation decision.
insert into public.videos(platform, external_id, removed_at) values ('bilibili','BV17x411w7KD', now());
update public.channels set last_checked_at = now() - interval '2 hours';
update video_tags_private.channel_imports set updated_at = now() - interval '2 hours';
select video_tags_private.queue_due_channels();
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  perform public.fail_channel_import((job->>'id')::uuid,(job->>'lease')::uuid,'rate_limited',true);
end;
$$;
set local role authenticated;
set local request.jwt.claim.sub = 'd0070000-0000-0000-0000-000000000002';
do $$
begin
  if jsonb_array_length(public.channel_feed()->'updates') <> 1
      or not (public.channel_feed()->'channels' @> '[{"following":true,"error":"rate_limited"}]')
    then raise exception 'Removed video visible, second follow lost, or failure hidden'; end if;
end;
$$;
set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  if public.channel_feed()->'updates' <> '[]'::jsonb
    or public.channel_feed()->'channels' @> '[{"following":true}]'
    or public.channel_feed()::text ~ 'rate_limited|d0070000-' then
    raise exception 'Anonymous feed leaked account data'; end if;
end;
$$;
reset role;
select '1..1';
select 'ok 1 - shared channel polling, follow isolation, update receipts, baseline and failures';
rollback;
