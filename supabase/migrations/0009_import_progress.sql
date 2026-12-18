-- Expose only the current account's backoff time. Keep leases and cursors private.
drop function public.list_channel_imports();
create function public.list_channel_imports()
returns table(id uuid, platform text, channel text, name text, status text,
              total integer, added integer, skipped integer, error text, updated_at timestamptz,
              channel_id uuid, watch_only boolean, retry_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select j.id, j.platform, j.channel, j.name, j.status, j.total, j.added, j.skipped, j.error,
         j.updated_at, j.channel_id, j.kind='watch', case when j.status='retry' then j.next_run_at end
  from video_tags_private.channel_imports j where j.user_id = (select auth.uid())
  order by (j.status in ('queued','retry','running')) desc,j.updated_at desc,j.id
  limit 30;
$$;
revoke all on function public.list_channel_imports() from public,anon,authenticated,service_role;
grant execute on function public.list_channel_imports() to authenticated;
