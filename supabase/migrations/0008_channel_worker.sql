-- A one-time ticket lets pg_net request one page without storing a service
-- role credential in a cron command, SQL file or request queue.
create table video_tags_private.worker_tickets (
  ticket uuid primary key default gen_random_uuid(),
  -- Operators can check provider reachability without publishing test content.
  probe jsonb,
  expires_at timestamptz not null default clock_timestamp() + interval '90 seconds'
);
alter table video_tags_private.worker_tickets enable row level security;
revoke all on video_tags_private.worker_tickets from public, anon, authenticated, service_role;

create function public.take_channel_ticket(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  source jsonb;
begin
  delete from video_tags_private.worker_tickets
  where ticket=p_ticket and expires_at>clock_timestamp() returning probe into source;
  if not found then return null; end if;
  if source is not null then return jsonb_build_object('probe',source); end if;
  return coalesce(public.claim_channel_import(),'"idle"'::jsonb);
end;
$$;
revoke all on function public.take_channel_ticket(uuid) from public, anon, authenticated, service_role;
grant execute on function public.take_channel_ticket(uuid) to service_role;
