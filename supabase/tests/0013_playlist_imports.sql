-- Local database only. Test both the user RPC boundary and the worker boundary.
begin;
insert into auth.users(id) values ('aa130000-0000-4000-8000-000000000001'),
  ('aa130000-0000-4000-8000-000000000002');
update public.profiles set is_admin = true where id = 'aa130000-0000-4000-8000-000000000001';
set local role anon;
do $$
begin
  if has_function_privilege(current_user, 'public.start_playlist_import(text)', 'EXECUTE')
     or has_function_privilege(current_user, 'public.list_playlist_import_items(uuid)', 'EXECUTE')
    then raise exception 'Anonymous access'; end if;
end $$;
set local role authenticated;
set local request.jwt.claim.sub = 'aa130000-0000-4000-8000-000000000002';
do $$
declare
  member uuid := auth.uid();
  manager text := 'aa130000-0000-4000-8000-000000000001';
  jid uuid;
begin
  perform public.request_import_access('playlist');
  begin
    perform public.start_playlist_import('PL1234567890');
    raise exception 'Pending user imported a playlist';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', manager, true);
  perform public.publish_work('youtube','AAAAAAAAAAA','Original','First','{}');
  perform public.publish_work('youtube','BBBBBBBBBBB','Removed','First','{}');
  perform public.remove_work('youtube-BBBBBBBBBBB');
  perform public.review_import_access(member, 'playlist', 'approved',
    (select requested_at from public.list_import_access() where user_id = member));
  perform set_config('request.jwt.claim.sub', member::text, true);
  begin
    perform public.start_channel_import('youtube','@OnlyPlaylist',true);
    raise exception 'Playlist grant enabled watch-only';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_playlist_import('https://example.org');
    raise exception 'URL accepted by ID-only RPC';
  exception when invalid_parameter_value then null; end;
  jid := public.start_playlist_import('PL1234567890');
  if public.start_playlist_import('PL1234567890') <> jid or
    not exists (select 1 from public.list_channel_imports() where id = jid and kind = 'playlist')
    then raise exception 'Active import not reused or listed'; end if;
  perform set_config('test.playlist',jid::text,true);
end $$;
reset role;
do $$
declare
  jid uuid := current_setting('test.playlist')::uuid;
  claim jsonb := public.claim_channel_import();
  lease_id uuid := (claim->>'lease')::uuid;
  page jsonb := '{"playlistId":"PL1234567890","name":"List","total":6,"next":"second","skipped":1,
    "items":[{"id":"CCCCCCCCCCC","creator":"One","channelId":"UC0123456789012345678901","title":"Third"},
             {"id":"AAAAAAAAAAA","creator":"Two","channelId":"UC0123456789012345678902","title":"Changed"},
             {"id":"BBBBBBBBBBB","creator":"Two","channelId":"UC0123456789012345678902","title":"Removed"}]}';
begin
  if claim->>'kind' is distinct from 'playlist' or (claim->>'id')::uuid <> jid
    then raise exception 'Claim mismatch'; end if;
  begin
    perform public.finish_channel_page(jid,lease_id,page || '{"playlistId":"PL1234567891"}');
    raise exception 'Wrong source accepted';
  exception when invalid_parameter_value then null; end;
  if not public.finish_channel_page(jid,lease_id,page) or public.finish_channel_page(jid,lease_id,page)
    then raise exception 'Wrong lease handling'; end if;
  update video_tags_private.channel_imports set claimed_at = null, next_run_at = now();
  claim := public.claim_channel_import();
  if claim->>'cursor' is distinct from 'second' then raise exception 'Lost cursor'; end if;
  if not public.finish_channel_page(jid,(claim->>'lease')::uuid,
    '{"playlistId":"PL1234567890","name":"List","total":6,"next":null,"skipped":0,
      "items":[{"id":"CCCCCCCCCCC","creator":"One","channelId":"UC0123456789012345678901","title":"Duplicate"},
               {"id":"DDDDDDDDDDD","creator":"Two","channelId":"UC0123456789012345678902","title":"Last"}]}')
    then raise exception 'Failed to commit final page'; end if;
  if not exists (select 1 from public.videos v join public.channels c on c.id = v.channel_id
      join video_tags_private.publishers p on p.video_id = v.id where v.external_id = 'DDDDDDDDDDD'
        and v.creator = 'Two' and c.external_id = 'UC0123456789012345678902' and p.user_id = auth.uid())
    or not exists (select 1 from public.videos where external_id = 'AAAAAAAAAAA' and title = 'Original')
    or exists (select 1 from public.follows)
    then raise exception 'Incorrect attribution or automatic follow'; end if;
end $$;

set local role authenticated;
do $$
declare
  jid uuid := current_setting('test.playlist')::uuid;
  member uuid := auth.uid();
begin
  if public.list_playlist_import_items(jid) is distinct from
       array['youtube-CCCCCCCCCCC','youtube-AAAAAAAAAAA','youtube-DDDDDDDDDDD']
    or not exists (select 1 from public.list_channel_imports()
      where id = jid and status = 'completed' and added = 2 and skipped = 4 and total = 6)
    then raise exception 'Incorrect ordered results or progress'; end if;
  perform public.request_import_access('channel');
  perform set_config('request.jwt.claim.sub','aa130000-0000-4000-8000-000000000001',true);
  if cardinality(public.list_playlist_import_items(jid)) <> 0 then raise exception 'Cross-account leak'; end if;
  perform public.review_import_access(member,'channel','approved',
    (select requested_at from public.list_import_access() where user_id = member and kind = 'channel'));
  perform set_config('request.jwt.claim.sub',member::text,true);
  perform public.start_playlist_import('PL9876543210');
  perform public.start_channel_import('youtube','@Approved');
end $$;
reset role;
update video_tags_private.channel_imports set claimed_at = null, next_run_at = now() - interval '1 minute'
  where kind = 'playlist';
do $$
declare
  member uuid := auth.uid();
  job jsonb := public.claim_channel_import();
  jid uuid := (job->>'id')::uuid;
begin
  if job->>'channel' is distinct from 'PL9876543210' then raise exception 'Missing lease'; end if;
  perform set_config('request.jwt.claim.sub','aa130000-0000-4000-8000-000000000001',true);
  perform public.review_import_access(member,'playlist','revoked',
    (select requested_at from public.list_import_access() where user_id = member and kind = 'playlist'));
  if not exists (select 1 from video_tags_private.channel_imports where id = jid and status = 'cancelled' and lease is null)
    or public.finish_channel_page(jid,(job->>'lease')::uuid,'{}')
    then raise exception 'Revocation did not stop a live lease'; end if;
  perform set_config('request.jwt.claim.sub',member::text,true);
  begin
    perform public.control_channel_import(jid,'retry');
    raise exception 'Revoked user resumed import';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.list_channel_imports()) <> 1
    or not exists(select 1 from public.list_channel_imports() where kind = 'channel' and status = 'queued')
    then raise exception 'Wrong access after revocation'; end if;
end $$;
select '1..1';
select 'ok 1 - playlist access, pagination, deduplication, ordering, isolation and revocation';
rollback;
