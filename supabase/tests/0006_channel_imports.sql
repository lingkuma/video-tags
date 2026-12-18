-- Run only in an isolated database after 0001..0006.
begin;
insert into auth.users(id) values
  ('d0060000-0000-0000-0000-000000000001'),
  ('d0060000-0000-0000-0000-000000000002');
-- Starting, retrying and completing channel imports require an admin in 0011.
update public.profiles set is_admin = true where id in
  ('d0060000-0000-0000-0000-000000000001', 'd0060000-0000-0000-0000-000000000002');

set local role anon;
do $$
begin
  begin
    perform public.start_channel_import('youtube','@Creator');
    raise exception 'Anonymous user queued a public import';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.list_channel_imports();
    raise exception 'Anonymous user could list jobs';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0060000-0000-0000-0000-000000000002';
select public.publish_work('youtube','same_______','Original','Creator',array['Keep']);
select public.publish_work('youtube','gone_______','Removed','Creator','{}');
select public.remove_work('youtube-gone_______');
set local request.jwt.claim.sub = 'd0060000-0000-0000-0000-000000000001';
do $$
declare
  job_id uuid;
  bad text;
begin
  foreach bad in array array[null,'','https://example.org','UCabcdef','@a/b','@bad?query','@x#y'] loop
    begin
      perform public.start_channel_import('youtube',bad);
      raise exception 'Invalid channel accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.start_channel_import('bilibili','0');
    raise exception 'Invalid UID accepted';
  exception when invalid_parameter_value then null;
  end;
  job_id := public.start_channel_import('youtube','@测试频道');
  if public.start_channel_import('youtube','@测试频道') is distinct from job_id then
    raise exception 'Concurrent duplicate created a second job';
  end if;
  perform set_config('test.job',job_id::text,true);
  begin
    perform public.claim_channel_import();
    raise exception 'User claimed another task';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.finish_channel_page(job_id,gen_random_uuid(),'{}');
    raise exception 'User could send untrusted results';
  exception when insufficient_privilege then null;
  end;
  begin
    perform lease from video_tags_private.channel_imports;
    raise exception 'Lease was exposed to client';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local request.jwt.claim.sub = 'd0060000-0000-0000-0000-000000000002';
do $$
begin
  if exists (select 1 from public.list_channel_imports()) then
    raise exception 'Admin read another user’s import';
  end if;
  begin
    perform public.control_channel_import(current_setting('test.job')::uuid,'cancel');
    raise exception 'Admin cancelled another user’s import';
  exception when sqlstate 'PT404' then null;
  end;
end;
$$;

set local role service_role;
set local request.jwt.claim.sub = '';
do $$
declare
  job jsonb := public.claim_channel_import();
  job_id uuid := current_setting('test.job')::uuid;
  lease_id uuid := (job->>'lease')::uuid;
  page jsonb := '{
    "name":"Creator","channelId":"UC0123456789012345678901","total":7,"skipped":1,"next":"pageTwo",
    "items":[
      {"id":"new________","title":"First","creator":"Creator","image":""},
      {"id":"new________","title":"Duplicate","creator":"","image":""},
      {"id":"same_______","title":"Edited","creator":"Copy","image":""},
      {"id":"gone_______","title":"Revived","creator":"","image":""},
      {"id":"other______","title":"Second","creator":"","image":""}
    ]}';
begin
  if (job->>'id')::uuid is distinct from job_id or lease_id is null
    or job->>'cursor' is not null or public.claim_channel_import() is not null then
    raise exception 'An import must run under one lease';
  end if;
  if public.finish_channel_page(job_id,gen_random_uuid(),page) then
    raise exception 'A conflicting lease was able to commit';
  end if;
  begin
    perform public.finish_channel_page(job_id,lease_id,
      jsonb_set(page,'{items,4,image}','"https://example.org/img.png"'));
    raise exception 'Untrusted image accepted';
  exception when invalid_parameter_value then null;
  end;
  if exists (select 1 from public.videos where external_id = 'new________') then
    raise exception 'Invalid page partially committed';
  end if;
  if not public.finish_channel_page(job_id,lease_id,page)
      or public.finish_channel_page(job_id,lease_id,page) then
    raise exception 'Page did not commit exactly once';
  end if;
  perform public.fail_channel_import(job_id,lease_id,'late_failure',false);
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0060000-0000-0000-0000-000000000001';
do $$
begin
  if not exists (select 1 from public.list_channel_imports() where status = 'queued'
      and added = 2 and skipped = 4 and total = 7 and error is null)
    or not exists (select 1 from public.read_catalog(0,50) where work_id = 'youtube-new________'
      and mine and title = 'First' and uploader = public.my_nickname())
    or not exists (select 1 from public.read_catalog(0,50) where work_id = 'youtube-same_______'
      and not mine and title = 'Original' and tags = array['Keep'])
    or exists (select 1 from public.read_catalog(0,50) where work_id = 'youtube-gone_______')
    or (select count(*) from public.videos v join public.channels c on c.id = v.channel_id
          where c.external_id = 'UC0123456789012345678901') <> 3 then
    raise exception 'Incorrect counters, attribution, channel mapping or soft removal';
  end if;
end;
$$;

reset role;
update video_tags_private.channel_imports set claimed_at = null, next_run_at = now();
set local role service_role;
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if job->>'cursor' is distinct from 'pageTwo' then raise exception 'Missing progress'; end if;
  perform set_config('test.old_lease',job->>'lease',true);
  perform public.fail_channel_import((job->>'id')::uuid,(job->>'lease')::uuid,'RATE_LIMIT',true);
  if public.claim_channel_import() is not null then raise exception 'Retry was immediate'; end if;
end;
$$;
reset role;
do $$
begin
  if not exists (select 1 from video_tags_private.channel_imports where status = 'retry'
    and next_run_at > now() + interval '50 seconds' and error = 'RATE_LIMIT') then
    raise exception 'Missing retry backoff';
  end if;
end;
$$;
update video_tags_private.channel_imports set claimed_at = null, next_run_at = now();
set local role service_role;
select set_config('test.expired',public.claim_channel_import()->>'lease',true);
reset role;
update video_tags_private.channel_imports set claimed_at = null, lease_until = now() - interval '1 second';
set local role service_role;
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if job->>'cursor' is distinct from 'pageTwo'
    or job->>'lease' = current_setting('test.expired')
    or public.finish_channel_page((job->>'id')::uuid,current_setting('test.expired')::uuid,'{}')
    then raise exception 'Lease takeover failed'; end if;
  perform set_config('test.cancelled',job->>'lease',true);
end;
$$;
set local role authenticated;
select public.control_channel_import(current_setting('test.job')::uuid,'cancel');
set local role service_role;
do $$
begin
  if public.finish_channel_page(current_setting('test.job')::uuid,current_setting('test.cancelled')::uuid,'{}')
    then raise exception 'Cancellation failed to invalidate the lease'; end if;
end;
$$;
set local role authenticated;
select public.control_channel_import(current_setting('test.job')::uuid,'retry');
reset role;
update video_tags_private.channel_imports set claimed_at = null, next_run_at = now();
set local role service_role;
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if job->>'cursor' is distinct from 'pageTwo' or not public.finish_channel_page(
    (job->>'id')::uuid,(job->>'lease')::uuid,
    '{"channelId":"UC0123456789012345678901","name":"Creator","total":null,"next":null,"skipped":0,
      "items":[{"id":"last_______","title":"Third","creator":"","image":""}]}') then
    raise exception 'Last page failed to commit';
  end if;
end;
$$;
set local role authenticated;
do $$
begin
  if not exists (select 1 from public.list_channel_imports() where status = 'completed'
      and added = 3 and skipped = 4 and total = 7)
    or array(select title from public.read_catalog(0,10) where mine) <> array['First','Second','Third']
    then raise exception 'Resume lost data or changed ordering'; end if;
  perform public.start_channel_import('bilibili','12345');
  perform public.start_channel_import('youtube','UC0123456789012345678901');
  perform public.start_channel_import('bilibili','67890');
  begin
    perform public.start_channel_import('youtube','@fourth');
    raise exception 'Exceeded active-import cap';
  exception when sqlstate 'PT429' then null;
  end;
end;
$$;
reset role;
update video_tags_private.channel_imports set claimed_at = null;
set local role service_role;
do $$
declare
  job jsonb := public.claim_channel_import();
begin
  if job->>'channel' is distinct from '12345' then raise exception 'Unexpected claim: %', job; end if;
  if not public.finish_channel_page(
      (job->>'id')::uuid,(job->>'lease')::uuid,
      '{"channelId":"12345","name":"UP主","total":1,"next":null,"skipped":0,"items":[
        {"id":"BV17x411w7KC","title":"测试","creator":"","image":"https://i1.hdslb.com/bfs/archive/test.webp"}]}')
    then raise exception 'Bilibili page not committed'; end if;
  if not exists (select 1 from public.videos where external_id = 'BV17x411w7KC'
      and creator = 'UP主' and thumbnail_url = 'https://i1.hdslb.com/bfs/archive/test.webp')
    then raise exception 'Bilibili cover or creator missing'; end if;
end;
$$;
reset role;

-- When a provider returns a cursor cycle, stop without advancing progress.
delete from video_tags_private.channel_imports where status <> 'completed';
update video_tags_private.channel_imports set claimed_at = null;
set local role authenticated;
select public.start_channel_import('bilibili','99999');
reset role;
do $$
declare
  job jsonb;
  token text;
  accepted boolean;
begin
  foreach token in array array['one','two','one'] loop
    update video_tags_private.channel_imports set claimed_at = null, next_run_at = now();
    job := public.claim_channel_import();
    if job is null then raise exception 'Missing claim for cursor test'; end if;
    accepted := public.finish_channel_page((job->>'id')::uuid,(job->>'lease')::uuid,
      jsonb_build_object('channelId','99999','name','分页测试','total',null,'skipped',1,
                         'items','[]'::jsonb,'next',token));
  end loop;
  if accepted or not exists (
      select 1 from video_tags_private.channel_imports where channel = '99999'
        and status = 'failed' and error = 'cursor_loop' and skipped = 2 and cursor_token = 'two'
    ) then raise exception 'Cursor cycle was not stopped'; end if;
end;
$$;

-- Bound retries even if workers repeatedly disappear before recording errors.
set local role authenticated;
select public.start_channel_import('bilibili','88888');
reset role;
do $$
declare
  job jsonb;
begin
  for i in 1..6 loop
    update video_tags_private.channel_imports set claimed_at = null,
      lease_until = case when status='running' then now() - interval '1 minute' end;
    job := public.claim_channel_import();
  end loop;
  if job is not null or not exists (
      select 1 from video_tags_private.channel_imports where channel = '88888'
        and status = 'failed' and error = 'timeout' and attempts = 5
    ) then raise exception 'Expired workers exhausted no retry budget'; end if;
end;
$$;

select '1..1';
select 'ok 1 - private channel tasks, leases, backoff, attribution, paging and cancellation';
rollback;
