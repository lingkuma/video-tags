-- Local/Supabase integration test. No test account, key or video survives.
begin;

insert into auth.users(id, email, email_confirmed_at) values
  ('aa100000-0000-4000-8000-000000000001', 'upload-a@example.invalid', now()),
  ('aa100000-0000-4000-8000-000000000002', 'upload-b@example.invalid', now()),
  ('aa100000-0000-4000-8000-000000000003', 'upload-c@example.invalid', null);

do $$
declare
  rpc regprocedure;
  storage regclass;
begin
  foreach storage in array array[
    'video_tags_private.upload_keys'::regclass, 'video_tags_private.telegram_links'::regclass,
    'video_tags_private.telegram_bindings'::regclass, 'video_tags_private.telegram_updates'::regclass,
    'video_tags_private.upload_tickets'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = storage)
      or has_table_privilege('anon', storage, 'SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege('authenticated', storage, 'SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege('service_role', storage, 'SELECT,INSERT,UPDATE,DELETE')
    then raise exception 'Unsafe direct access to %', storage; end if;
  end loop;
  foreach rpc in array array[
    'public.claim_telegram_update(bigint)'::regprocedure,
    'public.issue_telegram_binding(bigint,text)'::regprocedure,
    'public.telegram_account(bigint,text)'::regprocedure,
    'public.begin_external_upload(text,bigint,text)'::regprocedure,
    'public.finish_external_upload(text,jsonb)'::regprocedure
  ] loop
    if has_function_privilege('anon', rpc, 'EXECUTE')
      or has_function_privilege('authenticated', rpc, 'EXECUTE')
      or not has_function_privilege('service_role', rpc, 'EXECUTE')
    then raise exception 'Unexpected worker permissions for %', rpc; end if;
  end loop;
  foreach rpc in array array[
    'public.external_upload_settings()'::regprocedure, 'public.rotate_upload_key(uuid)'::regprocedure,
    'public.revoke_upload_key(uuid)'::regprocedure, 'public.preview_telegram_binding(text)'::regprocedure,
    'public.confirm_telegram_binding(text,uuid)'::regprocedure, 'public.unlink_telegram(uuid)'::regprocedure,
    'public.set_telegram_visibility(text,uuid)'::regprocedure
  ] loop
    if has_function_privilege('anon', rpc, 'EXECUTE')
      or not has_function_privilege('authenticated', rpc, 'EXECUTE')
      or has_function_privilege('service_role', rpc, 'EXECUTE')
    then raise exception 'Unexpected browser permissions for %', rpc; end if;
  end loop;
  if has_function_privilege('authenticated', 'video_tags_private.add_private_upload(uuid,jsonb)', 'EXECUTE')
  then raise exception 'Private writer callable by user'; end if;
end $$;

set local role service_role;
do $$
declare
  link jsonb;
begin
  if not public.claim_telegram_update(81001000001) then raise exception 'First delivery rejected'; end if;
  if public.claim_telegram_update(81001000001) or not public.claim_telegram_update(81001000000)
    then raise exception 'Replay accepted or out-of-order delivery rejected'; end if;
  if public.telegram_account(41001000001, null) is distinct from
    '{"bound":false,"visibility":null,"displayName":null}'::jsonb
    then raise exception 'Unknown sender is bound'; end if;
  begin
    perform public.begin_external_upload(null, 41001000001, null);
    raise exception 'Unbound Telegram upload';
  exception when sqlstate 'PT403' then if sqlerrm <> 'not_bound' then raise; end if; end;
  perform set_config('test.replaced', public.issue_telegram_binding(41001000001, 'Old')->>'token', true);
  link := public.issue_telegram_binding(41001000001, '昵称 @example');
  if (link->>'token') !~ '^[0-9a-f]{64}$'
    or (link->>'expiresAt')::timestamptz not between clock_timestamp() + interval '9 minutes'
      and clock_timestamp() + interval '10 minutes'
    then raise exception 'Invalid binding credentials'; end if;
  perform set_config('test.link', link->>'token', true);
  perform set_config('test.expired', public.issue_telegram_binding(41001000002, 'Other')->>'token', true);
end $$;
reset role;
update video_tags_private.telegram_links set expires_at = now() - interval '1 second' where telegram_id = 41001000002;

set local role authenticated;
set local request.jwt.claim.sub = 'aa100000-0000-4000-8000-000000000003';
do $$
begin
  begin
    perform public.rotate_upload_key(auth.uid());
    raise exception 'Unconfirmed email generated a key';
  exception when sqlstate 'PT403' then if sqlerrm <> 'email_unverified' then raise; end if; end;
  begin
    perform public.confirm_telegram_binding(current_setting('test.link'), auth.uid());
    raise exception 'Unconfirmed email linked Telegram';
  exception when sqlstate 'PT403' then if sqlerrm <> 'email_unverified' then raise; end if; end;
end $$;

set local request.jwt.claim.sub = 'aa100000-0000-4000-8000-000000000001';
do $$
declare
  preview jsonb;
  raw_key text;
  settings jsonb;
begin
  begin
    perform public.preview_telegram_binding(current_setting('test.replaced'));
    raise exception 'Replaced token still works';
  exception when sqlstate 'PT410' then null; end;
  begin
    perform public.confirm_telegram_binding(current_setting('test.expired'), auth.uid());
    raise exception 'Expired token still works';
  exception when sqlstate 'PT410' then null; end;
  begin
    perform public.confirm_telegram_binding(current_setting('test.link'), 'aa100000-0000-4000-8000-000000000002');
    raise exception 'Switched account silently bound';
  exception when sqlstate 'PT409' then if sqlerrm <> 'account_changed' then raise; end if; end;
  preview := public.preview_telegram_binding(current_setting('test.link'));
  if preview->>'id' is distinct from '41001000001' or preview->>'name' is distinct from '昵称 @example'
    or preview->>'expiresAt' is null then raise exception 'Wrong preview'; end if;
  perform public.confirm_telegram_binding(current_setting('test.link'), auth.uid());
  begin
    perform public.confirm_telegram_binding(current_setting('test.link'), auth.uid());
    raise exception 'Reused binding token accepted';
  exception when sqlstate 'PT410' then null; end;
  raw_key := public.rotate_upload_key(auth.uid())->>'key';
  settings := public.external_upload_settings();
  if raw_key is null or raw_key !~ '^vt_[0-9a-f]{64}$'
    or settings#>>'{apiKey,prefix}' is distinct from left(raw_key, 11)
    or settings#>>'{apiKey,lastUsedAt}' is not null or settings::text like '%' || raw_key || '%'
    or settings#>>'{telegram,visibility}' is distinct from 'public'
    or settings#>>'{telegram,id}' is distinct from '41001000001'
    then raise exception 'Unsafe or invalid upload settings'; end if;
  perform set_config('test.key_a', raw_key, true);
end $$;

set local request.jwt.claim.sub = 'aa100000-0000-4000-8000-000000000002';
do $$
begin
  if public.external_upload_settings() is distinct from '{"apiKey":null,"telegram":null}'::jsonb
    then raise exception 'Settings visible across accounts'; end if;
  perform set_config('test.key_b', public.rotate_upload_key(auth.uid())->>'key', true);
end $$;

set local role service_role;
do $$
declare
  status jsonb := public.telegram_account(41001000001, null);
  upload jsonb;
  video constant jsonb := '{"platform":"youtube","externalId":"T0010_TestA","title":"原始标题","channelTitle":"原作者"}';
  result jsonb;
begin
  if status->>'visibility' is distinct from 'public' or status->>'displayName' is null
    or status->>'bound' is distinct from 'true' or status::text ~ 'aa100000|@'
    then raise exception 'Missing nickname or account details leaked'; end if;
  begin
    perform public.issue_telegram_binding(41001000001, 'New owner');
    raise exception 'Cannot issue a new link while bound';
  exception when sqlstate 'PT409' then if sqlerrm <> 'already_bound' then raise; end if; end;
  perform set_config('test.second', public.issue_telegram_binding(41001000002, 'Other')->>'token', true);
  begin
    perform public.begin_external_upload('vt_' || repeat('0', 64), null, null);
    raise exception 'Wrong key accepted';
  exception when sqlstate 'PT401' then null; end;
  begin
    perform public.begin_external_upload(null, 41001000001, 'public');
    raise exception 'Telegram visibility overridden';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.begin_external_upload(current_setting('test.key_a'), null, 'everyone');
    raise exception 'Invalid visibility accepted';
  exception when invalid_parameter_value then null; end;
  upload := public.begin_external_upload(null, 41001000001, null);
  result := public.finish_external_upload(upload->>'ticket', video);
  if result is distinct from '{"created":true,"workId":"youtube-T0010_TestA","visibility":"public"}'::jsonb
    then raise exception 'Missing Telegram publication'; end if;
  begin
    perform public.finish_external_upload(upload->>'ticket', video);
    raise exception 'Reused upload ticket accepted';
  exception when sqlstate 'PT403' then if sqlerrm <> 'invalid_ticket' then raise; end if; end;
  upload := public.begin_external_upload(current_setting('test.key_b'), null, null);
  result := public.finish_external_upload(upload->>'ticket', video || '{"title":"替换标题"}');
  if result->>'created' is distinct from 'false' or result->>'visibility' is distinct from 'public'
    then raise exception 'Duplicate API submission created work'; end if;
  upload := public.begin_external_upload(null, 41001000001, null);
  if public.telegram_account(41001000001, 'private')->>'visibility' is distinct from 'private'
    then raise exception 'Bot preference not persisted'; end if;
  begin
    perform public.finish_external_upload(upload->>'ticket', video);
    raise exception 'Published after private preference changed';
  exception when sqlstate 'PT403' then null; end;
  upload := public.begin_external_upload(null, 41001000001, null);
  result := public.finish_external_upload(upload->>'ticket',
    '{"platform":"bilibili","externalId":"BV100000Test","title":"私人视频","channelTitle":"私人作者",
      "thumbnailUrl":"https://i2.hdslb.com/bfs/archive/abcd.webp","durationSec":3671}');
  if result->>'visibility' is distinct from 'private' or result->>'created' is distinct from 'true'
    then raise exception 'Private Telegram submission failed'; end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa100000-0000-4000-8000-000000000001';
do $$
declare
  original jsonb;
  bookmark jsonb := '{"id":"youtube-T0010_TestA","platform":"youtube","externalId":"T0010_TestA",
      "title":"公共引用","tags":["公开标签"],"image":"","duration":"","creator":"原作者",
      "watchUrl":"https://www.youtube.com/watch?v=T0010_TestA"}';
begin
  begin
    perform public.confirm_telegram_binding(current_setting('test.second'), auth.uid());
    raise exception 'Second sender silently replaced existing binding';
  exception when sqlstate 'PT409' then if sqlerrm <> 'already_bound' then raise; end if; end;
  if not exists (
    select 1 from public.read_catalog(0,500) where work_id = 'youtube-T0010_TestA'
    and mine and title = '原始标题' and creator = '原作者' and uploader = public.my_nickname()
  ) then raise exception 'Original public attribution or metadata changed'; end if;
  select snapshot into strict original from public.account_libraries where user_id = auth.uid() and revision = 1;
  if original#>>'{videos,0,watchUrl}' is distinct from 'https://www.bilibili.com/video/BV100000Test'
    or original#>>'{videos,0,duration}' is distinct from '1:01:11'
    or original#>>'{videos,0,image}' is distinct from 'https://i2.hdslb.com/bfs/archive/abcd.webp'
    then raise exception 'Private item incompatible with browser'; end if;
  perform public.save_account_library(auth.uid(), original || jsonb_build_object(
    'videos', (original->'videos') || jsonb_build_array(bookmark),
    'savedIds', '["youtube-T0010_TestA"]'::jsonb, 'catalogRefs', '["youtube-T0010_TestA"]'::jsonb,
    'playlists', '[{"id":"aa100000-0000-4000-8000-000000000011","name":"私人列表","videoIds":["youtube-T0010_TestA"]}]'::jsonb,
    'authorNotes', '[{"creator":"私人作者","description":"私人备注"}]'::jsonb), 1);
end $$;

set local role service_role;
do $$
declare
  upload jsonb;
  video jsonb := '{"platform":"youtube","externalId":"T0010_TestA","title":"私人标题"}';
begin
  upload := public.begin_external_upload(current_setting('test.key_a'), null, 'private');
  if public.finish_external_upload(upload->>'ticket', video)->>'created' is distinct from 'true'
    then raise exception 'Could not save public bookmark privately'; end if;
  upload := public.begin_external_upload(current_setting('test.key_a'), null, 'private');
  if public.finish_external_upload(upload->>'ticket', video || '{"title":"替换私人标题"}')->>'created'
    is distinct from 'false' then raise exception 'Duplicated existing private item'; end if;
  upload := public.begin_external_upload(current_setting('test.key_a'), null, 'public');
  begin
    perform public.finish_external_upload(upload->>'ticket', video || '{"externalId":"invalid"}');
    raise exception 'Invalid video accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.finish_external_upload(upload->>'ticket',
      '{"platform":"bilibili","externalId":"BV100000Test","title":"bad","thumbnailUrl":"https://example.invalid/x.jpg"}');
    raise exception 'Untrusted Bilibili thumbnail accepted';
  exception when invalid_parameter_value then null; end;
  perform set_config('test.inflight_api', upload->>'ticket', true);
  perform set_config('test.inflight_tg', public.begin_external_upload(null, 41001000001, null)->>'ticket', true);
end $$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa100000-0000-4000-8000-000000000001';
do $$
declare
  updated jsonb;
begin
  select snapshot into strict updated from public.account_libraries where user_id = auth.uid() and revision = 3;
  if jsonb_array_length(updated->'videos') <> 2 or updated#>>'{videos,0,title}' is distinct from '私人标题'
    or updated#>'{videos,0,tags}' is distinct from '[]'::jsonb or updated->'catalogRefs' is distinct from '[]'::jsonb
    or updated#>>'{savedIds,0}' is distinct from 'youtube-T0010_TestA'
    or updated#>>'{playlists,0,videoIds,0}' is distinct from 'youtube-T0010_TestA'
    or updated#>>'{authorNotes,0,description}' is distinct from '私人备注'
    then raise exception 'Lost private edits, bookmarks or playlists'; end if;
  begin
    perform public.save_account_library(auth.uid(), updated, 2);
    raise exception 'A stale browser overwrote an external upload';
  exception when sqlstate 'PT409' then null; end;
  if public.external_upload_settings()#>>'{apiKey,lastUsedAt}' is null
    then raise exception 'Last use not recorded'; end if;
  perform set_config('test.new_key', public.rotate_upload_key(auth.uid())->>'key', true);
  perform public.set_telegram_visibility('public', auth.uid());
  perform public.unlink_telegram(auth.uid());
  perform public.unlink_telegram(auth.uid());
  begin
    perform public.set_telegram_visibility('private', auth.uid());
    raise exception 'Changed preference on an unbound account';
  exception when sqlstate 'PT409' then if sqlerrm <> 'not_bound' then raise; end if; end;
end $$;

set local request.jwt.claim.sub = 'aa100000-0000-4000-8000-000000000002';
do $$
begin
  if exists (select 1 from public.account_libraries)
    then raise exception 'Private library visible to another account'; end if;
  if exists (select 1 from public.read_catalog(0,500) where work_id = 'bilibili-BV100000Test'
    or (work_id = 'youtube-T0010_TestA' and (title <> '原始标题' or mine)))
    then raise exception 'Private data leaked to public catalog'; end if;
end $$;

set local role service_role;
do $$
declare
  video jsonb := '{"platform":"youtube","externalId":"T0010_TestA","title":"重新提交"}';
  ticket text;
begin
  begin
    perform public.begin_external_upload(current_setting('test.key_a'), null, null);
    raise exception 'Rotated key still valid';
  exception when sqlstate 'PT401' then null; end;
  foreach ticket in array array[current_setting('test.inflight_api'), current_setting('test.inflight_tg')] loop
    begin
      perform public.finish_external_upload(ticket, video);
      raise exception 'Revoked or unlinked credential still valid';
    exception when sqlstate 'PT403' then null; end;
  end loop;
  perform set_config('test.expiring', public.begin_external_upload(current_setting('test.new_key'), null, 'public')->>'ticket', true);
end $$;
reset role;

update video_tags_private.upload_tickets set expires_at = now() - interval '1 second'
  where ticket_digest = sha256(convert_to(current_setting('test.expiring'), 'UTF8'));
update public.videos set removed_at = now() where platform = 'youtube' and external_id = 'T0010_TestA';
update video_tags_private.publish_limits set attempts = array_fill(clock_timestamp(), array[19])
  where user_id = 'aa100000-0000-4000-8000-000000000002';

set local role service_role;
do $$
declare
  video jsonb := '{"platform":"youtube","externalId":"T0010_TestA","title":"重新提交"}';
  ticket text;
begin
  begin
    perform public.finish_external_upload(current_setting('test.expiring'), video);
    raise exception 'Expired upload still valid';
  exception when sqlstate 'PT403' then null; end;
  ticket := public.begin_external_upload(current_setting('test.key_b'), null, 'public')->>'ticket';
  begin
    perform public.finish_external_upload(ticket, video);
    raise exception 'Removed work republished';
  exception when sqlstate 'PT410' then if sqlerrm <> 'removed' then raise; end if; end;
  begin
    perform public.begin_external_upload(current_setting('test.key_b'), null, 'private');
    raise exception 'Rate limit bypassed';
  exception when sqlstate 'PT429' then if sqlerrm <> 'rate_limited' then raise; end if; end;
end $$;
reset role;

-- Fill the private library with 500 valid links. A failed upload must not
-- truncate the existing data or increment the account's revision.
update public.account_libraries set snapshot = jsonb_build_object('savedIds', '[]'::jsonb,
  'videos', (select jsonb_agg(jsonb_build_object(
    'platform','youtube','externalId',ext,'id','youtube-' || ext,'title',ext,'creator','',
    'tags','[]'::jsonb,'image','','duration','','watchUrl','https://www.youtube.com/watch?v=' || ext))
    from (select lpad(i::text, 11, '0') as ext from generate_series(1, 500) i) ids))
  where user_id = 'aa100000-0000-4000-8000-000000000001';
set local role service_role;
do $$
declare
  ticket text := public.begin_external_upload(current_setting('test.new_key'), null, 'private')->>'ticket';
begin
  begin
    perform public.finish_external_upload(ticket, '{"platform":"youtube","externalId":"T0010_TestB","title":"超过容量"}');
    raise exception 'Library size cap bypassed';
  exception when sqlstate 'PT409' then if sqlerrm <> 'library_full' then raise; end if; end;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa100000-0000-4000-8000-000000000001';
do $$
begin
  if not exists (select 1 from public.account_libraries where user_id = auth.uid() and revision = 3
    and jsonb_array_length(snapshot->'videos') = 500)
    then raise exception 'Failed write corrupted library'; end if;
  perform public.revoke_upload_key(auth.uid());
  perform public.revoke_upload_key(auth.uid());
end $$;

set local role service_role;
do $$
begin
  begin
    perform public.begin_external_upload(current_setting('test.new_key'), null, null);
    raise exception 'Revoked API key accepted';
  exception when sqlstate 'PT401' then null; end;
end $$;
reset role;

select '1..1';
select 'ok 1 - upload credentials, Telegram binding, scoped writes, attribution, revisions, revocation and limits';
rollback;
