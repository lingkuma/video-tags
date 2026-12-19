-- Run after 0001..0012 in an isolated database.
begin;
insert into auth.users(id) values
  ('aa120000-0000-4000-8000-000000000001'),
  ('aa120000-0000-4000-8000-000000000002'),
  ('aa120000-0000-4000-8000-000000000003');
update public.profiles set is_admin = true where id = 'aa120000-0000-4000-8000-000000000001';
do $$
declare
  admin_id uuid := 'aa120000-0000-4000-8000-000000000001';
  member uuid := 'aa120000-0000-4000-8000-000000000002';
  capability text;
begin
  foreach capability in array array['channel', 'playlist'] loop
    if not video_tags_private.can_import(admin_id, capability)
      or video_tags_private.can_import(member, capability)
      or video_tags_private.can_import(null, capability)
      then raise exception 'Incorrect default access'; end if;
    perform video_tags_private.require_import_access(admin_id, capability);
    begin
      perform video_tags_private.require_import_access(member, capability);
      raise exception 'Missing grant accepted';
    exception when insufficient_privilege then null; end;
  end loop;
  if video_tags_private.can_import(admin_id, 'unknown') then raise exception 'Unknown grant'; end if;
end $$;

set local role anon;
do $$
begin
  if has_function_privilege(current_user, 'public.list_import_access()', 'EXECUTE')
    or has_function_privilege(current_user, 'public.request_import_access(text)', 'EXECUTE')
    or has_function_privilege(current_user, 'public.review_import_access(uuid,text,text,timestamptz)', 'EXECUTE')
    then raise exception 'Guest access to applications'; end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa120000-0000-4000-8000-000000000002';
do $$
declare
  submitted timestamptz;
begin
  if has_table_privilege(current_user, 'video_tags_private.import_access', 'select,insert,update,delete')
    or has_function_privilege(current_user, 'video_tags_private.can_import(uuid,text)', 'EXECUTE')
    or has_function_privilege(current_user, 'video_tags_private.require_import_access(uuid,text)', 'EXECUTE')
    then raise exception 'Direct access to internal grants'; end if;
  begin
    perform public.request_import_access('admin');
    raise exception 'Requested unknown capability';
  exception when invalid_parameter_value then null; end;
  perform public.request_import_access('playlist');
  select requested_at into strict submitted from public.list_import_access();
  perform public.request_import_access('playlist');
  if (select count(*) from public.list_import_access()) <> 1
    or not exists (select 1 from public.list_import_access()
      where user_id = auth.uid() and kind = 'playlist' and status = 'pending' and requested_at = submitted)
    then raise exception 'Duplicate application changed request'; end if;
  begin
    perform public.review_import_access(auth.uid(), 'playlist', 'approved', submitted);
    raise exception 'Member approved own request';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub = 'aa120000-0000-4000-8000-000000000003';
do $$
begin
  if exists (select 1 from public.list_import_access()) then raise exception 'Other account visible'; end if;
  perform public.request_import_access('channel');
end $$;

set local request.jwt.claim.sub = 'aa120000-0000-4000-8000-000000000001';
do $$
declare
  member uuid := 'aa120000-0000-4000-8000-000000000002';
  submitted timestamptz;
begin
  perform public.request_import_access('channel');
  if (select count(*) from public.list_import_access()) <> 2 then raise exception 'Admin list incorrect'; end if;
  select requested_at into strict submitted from public.list_import_access() where user_id = member;
  perform public.review_import_access(member, 'playlist', 'approved', submitted);
  begin
    perform public.review_import_access(member, 'playlist', 'rejected', submitted);
    raise exception 'Second review overwrote approval';
  exception when sqlstate 'PT409' then null; end;
end $$;
set local request.jwt.claim.sub = 'aa120000-0000-4000-8000-000000000002';
select public.request_import_access('playlist');
reset role;
do $$
begin
  perform video_tags_private.require_import_access(auth.uid(), 'playlist');
  if not video_tags_private.can_import(auth.uid(), 'playlist')
    or video_tags_private.can_import(auth.uid(), 'channel')
    then raise exception 'Capabilities not independent'; end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa120000-0000-4000-8000-000000000001';
do $$
declare
  member uuid := 'aa120000-0000-4000-8000-000000000002';
  admin_id uuid := auth.uid();
  submitted timestamptz;
  later timestamptz;
begin
  select requested_at into strict submitted from public.list_import_access() where user_id = member;
  perform public.review_import_access(member, 'playlist', 'revoked', submitted);
  perform set_config('request.jwt.claim.sub', member::text, true);
  if (select status from public.list_import_access()) is distinct from 'revoked'
    then raise exception 'Revocation not visible'; end if;
  perform public.request_import_access('playlist');
  select requested_at into strict later from public.list_import_access() where status = 'pending';
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  begin
    perform public.review_import_access(member, 'playlist', 'approved', submitted);
    raise exception 'Stale approval applied to new application';
  exception when sqlstate 'PT409' then null; end;
  perform public.review_import_access(member, 'playlist', 'rejected', later);
  perform set_config('request.jwt.claim.sub', member::text, true);
  perform public.request_import_access('playlist');
  if (select status from public.list_import_access()) is distinct from 'pending'
    then raise exception 'Reapplication after rejection failed'; end if;
end $$;
reset role;
do $$
begin
  if video_tags_private.can_import(auth.uid(), 'playlist') then raise exception 'Pending grant active'; end if;
  begin
    perform video_tags_private.require_import_access(auth.uid(), 'playlist');
    raise exception 'Old grant survived revocation';
  exception when insufficient_privilege then null; end;
end $$;

select '1..1';
select 'ok 1 - scoped import access, account isolation, duplicate submissions, stale reviews and revocation';
rollback;
