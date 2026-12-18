-- Hosted PostgreSQL only. Replace PROJECT_REF with this project's public ref.
-- Reinstalling this script updates the named schedule in place.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function video_tags_private.dispatch_imports()
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  nonce uuid;
  request_id bigint;
begin
  if not pg_try_advisory_xact_lock(6009, 0) then return null; end if;
  delete from video_tags_private.worker_tickets where expires_at <= clock_timestamp();
  perform video_tags_private.queue_due_channels();
  if not exists (
    select 1 from video_tags_private.channel_imports
    where (status in ('queued','retry') and next_run_at <= clock_timestamp())
       or (status='running' and lease_until <= clock_timestamp())
  ) or exists(select 1 from video_tags_private.worker_tickets) then
    return null;
  end if;
  insert into video_tags_private.worker_tickets default values returning ticket into nonce;
  select net.http_post(
    url := 'https://PROJECT_REF.supabase.co/functions/v1/channel-import',
    headers := jsonb_build_object('Content-Type','application/json','x-channel-ticket',nonce),
    body := '{}'::jsonb, timeout_milliseconds := 85000
  ) into request_id;
  return request_id;
end $$;
revoke all on function video_tags_private.dispatch_imports() from public,anon,authenticated,service_role;

select cron.schedule('video-tags-channel-imports','* * * * *',
  'select video_tags_private.dispatch_imports()');
