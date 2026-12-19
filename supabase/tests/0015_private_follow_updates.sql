-- Exercise the original incident: direct follow, no previous check, and a
-- complete first page from an older worker, including a historical cursor.
begin;
insert into auth.users(id) values
  ('d0150000-0000-4000-8000-000000000001'),
  ('d0150000-0000-4000-8000-000000000002');
insert into public.channels(id,platform,external_id,title) values
  ('c0150000-0000-4000-8000-000000000001','youtube','UC0123456789012345678901','Example');
insert into public.follows(user_id,channel_id,created_at) values
  ('d0150000-0000-4000-8000-000000000001','c0150000-0000-4000-8000-000000000001',now()-interval '1 day'),
  ('d0150000-0000-4000-8000-000000000002','c0150000-0000-4000-8000-000000000001',now()-interval '2 hours');
-- A manual link may already exist. Polling cannot change that row or skip
-- notifying subscribers just because someone has published the link.
insert into public.videos(platform,external_id,title)
  values ('youtube','new________','Original');

do $$
declare
  job jsonb;
  page jsonb;
begin
  select jsonb_build_object('channelId','UC0123456789012345678901','name','Example',
    'total',999,'next','history','skipped',0,'items',
    jsonb_agg(jsonb_build_object('id',k,'title',k,'creator','','image','','publishedAt',t)))
    into page from (values
      ('old________',now()-interval '1 day'),
      ('ancient____',now()-interval '2 years'),
      ('unknown____',null),
      ('future_____',now()+interval '1 day'),
      ('new________',now()-interval '1 hour'),
      ('new________',now()-interval '1 hour'),
      ('delayed____',now()-interval '3 hours')
    ) releases(k,t);
  perform video_tags_private.queue_due_channels();
  job := public.claim_channel_import();
  if (job->>'since')::timestamptz is distinct from now()-interval '1 day'
    or not public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,page)
    then raise exception 'First poll lost the earliest follow'; end if;
  if (select count(*) from video_tags_private.channel_events) <> 2
    or exists (select 1 from video_tags_private.channel_imports where status <> 'completed')
    then raise exception 'Historical, undated, future or repeated rows crossed the boundary'; end if;

  perform set_config('request.jwt.claim.sub','d0150000-0000-4000-8000-000000000001',true);
  if jsonb_array_length(public.channel_feed()->'updates') <> 2
    then raise exception 'First poll missed an eligible release'; end if;
  perform public.read_channel_updates('youtube-new________');

  -- On an overlapping check only one late release is new. The apparent
  -- channel total stays exactly the same, and previous receipts must survive.
  update public.channels set last_checked_at = now()-interval '2 hours';
  update video_tags_private.channel_imports set updated_at = now()-interval '2 hours';
  perform video_tags_private.queue_due_channels();
  job := public.claim_channel_import();
  page := jsonb_set(page,'{items,1}',jsonb_build_object('id','backlog____','title','Backlog',
    'creator','','image','','publishedAt',now()-interval '4 hours'));
  if (job->>'since')::timestamptz is distinct from now()-interval '8 hours'
    or not public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,page)
    then raise exception 'Overlap was not applied'; end if;
  if (select count(*) from video_tags_private.channel_events) <> 3
    or not (public.channel_feed()->'updates' @> '[{"work_id":"youtube-new________","unread":false}]')
    then raise exception 'Overlap lost an update or reset read status'; end if;
  if (select count(*) from public.videos) <> 1 or exists (select 1 from public.videos
      where title <> 'Original' or channel_id is not null) or exists (select 1 from video_tags_private.publishers)
    then raise exception 'A private poll touched the catalogue'; end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0150000-0000-4000-8000-000000000002';
do $$
begin
  if jsonb_array_length(public.channel_feed()->'updates') <> 1
    or not (public.channel_feed()->'updates' @> '[{"work_id":"youtube-new________","unread":true,"creator":"Example"}]')
    then raise exception 'Second follower inherited another account’s history or read status'; end if;
  begin
    perform * from video_tags_private.channel_events;
    raise exception 'Private events directly readable';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select '1..1';
select 'ok 1 - first private poll, exact timestamps, overlapping scans and catalogue isolation';
rollback;
