begin;
insert into auth.users(id) values ('d0070000-0000-0000-0000-000000000003');
update public.profiles set is_admin = true where id = 'd0070000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = 'd0070000-0000-0000-0000-000000000003';
select public.start_channel_import('youtube','@Example',true);
reset role;
-- Simulate a wait for the worker to resolve the URL.
update video_tags_private.channel_imports set created_at=now()-interval '5 minutes';

do $$
declare
  job jsonb := public.claim_channel_import();
  first_page jsonb := '{"name":"Example","channelId":"UC0123456789012345678901","total":150,"next":"history","skipped":0,
  "items":[{"id":"old________","title":"Past","creator":"Example","image":""}]}';
begin
  if job->>'mode' is distinct from 'watch'
    or not public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,first_page)
    or exists(select 1 from public.videos where external_id='old________') then
    raise exception 'A subscription published a historical work';
  end if;
  if not exists (select 1 from public.list_channel_imports() where status='completed' and watch_only)
     or not (public.channel_feed()->'channels' @> '[{"following":true}]')
     or public.channel_feed()->'updates'<>'[]'::jsonb then
    raise exception 'Watch baseline did not finish correctly';
  end if;
  update video_tags_private.channel_imports set claimed_at=null;
  perform video_tags_private.queue_due_channels();
  job:=public.claim_channel_import();
  if (job->>'since')::timestamptz is distinct from now()-interval '5 minutes'
    then raise exception 'Watch failed to schedule from request time'; end if;
  perform public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,
   jsonb_set(first_page,'{items}', jsonb_set('[{"id":"new________","title":"New","creator":"Example","image":""},
     {"id":"old________","title":"Old","creator":"Example","image":""},
     {"id":"older______","title":"Older","creator":"Example","image":""}]',
     '{0,publishedAt}',to_jsonb(now()-interval '2 minutes'))));
  if exists (select 1 from public.videos)
    or jsonb_array_length(public.channel_feed()->'updates') <> 1
    or not (public.channel_feed()->'updates' @> '[{"work_id":"youtube-new________","unread":true}]')
    or exists (select 1 from video_tags_private.channel_imports where status <> 'completed')
    then raise exception 'Polling past the watch-only boundary imported history'; end if;
end $$;
select '1..1';
select 'ok 1 - subscribing to future videos does not publish a channel archive';
rollback;
