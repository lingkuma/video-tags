-- Run on a test database with migrations 0001 through 0004. Everything rolls back.
begin;

-- 0001 originally granted column access. Check column grants as well as RLS
-- so restoring either path unintentionally is caught by this test.
do $$
declare
  client_role text;
begin
  foreach client_role in array array['anon', 'authenticated'] loop
    if has_any_column_privilege(client_role, 'public.profiles', 'SELECT, INSERT, UPDATE')
      or has_table_privilege(client_role, 'public.profiles', 'DELETE, TRUNCATE') then
      raise exception 'Unexpected direct profile grant for %', client_role;
    end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'public.profiles'::regclass)
    or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles'
      and roles && array['public','anon','authenticated']::name[]) then
    raise exception 'Profiles must deny direct client access by default';
  end if;
end;
$$;

insert into auth.users (id) values
  ('d0010000-0000-0000-0000-000000000001'),
  ('d0010000-0000-0000-0000-000000000002'),
  ('d0010000-0000-0000-0000-000000000003');

set local role service_role;
update public.profiles set is_admin = true where id = 'd0010000-0000-0000-0000-000000000003';
insert into public.channels (id, platform, external_id)
values ('d0010000-0000-0000-0000-000000000004', 'youtube', 'rls-test-channel');
insert into public.videos (id, platform, external_id, channel_id)
values ('d0010000-0000-0000-0000-000000000005', 'youtube', 'rls-test-video',
        'd0010000-0000-0000-0000-000000000004');
insert into public.tags (id, name, scope)
values ('d0010000-0000-0000-0000-000000000006', 'rls-test-public-tag', 'public');

set local role authenticated;
set local request.jwt.claim.sub = 'd0010000-0000-0000-0000-000000000001';

do $$
declare
  actor uuid := 'd0010000-0000-0000-0000-000000000001';
  other_actor uuid := 'd0010000-0000-0000-0000-000000000002';
  sample_channel uuid := 'd0010000-0000-0000-0000-000000000004';
  sample_video uuid := 'd0010000-0000-0000-0000-000000000005';
  public_tag uuid := 'd0010000-0000-0000-0000-000000000006';
  private_tag uuid;
  folder uuid;
  playlist uuid;
begin
  if nullif(public.my_nickname(), '') is null or public.catalog_admin() is distinct from false then
    raise exception 'Signup should create a named, non-administrator profile';
  end if;
  begin
    perform display_name from public.profiles;
    raise exception 'Profile names should be accessed through authorized RPCs only';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set display_name = 'RLS Test Owner' where id = actor;
    raise exception 'Direct profile changes should be forbidden even for the owner';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set display_name = 'Wrong owner' where id = other_actor;
    raise exception 'Another profile should not be editable';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set is_admin = true where id = actor;
    raise exception 'A user should not be able to make themselves an admin';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.videos (platform, external_id) values ('youtube', 'forbidden-video');
    raise exception 'Authenticated users should not be able to write the catalogue';
  exception when insufficient_privilege then null;
  end;

  insert into public.tags (name, scope, owner_id)
    values ('rls-test-private-tag', 'private', actor) returning id into private_tag;
  insert into public.tags (name, scope) values ('rls-test-created-public-tag', 'public');
  update public.tags set name = 'rls-test-renamed-private-tag' where id = private_tag;
  if not found then raise exception 'The owner should be able to update a private tag'; end if;
  update public.tags set alias_of = public_tag where id = private_tag;
  if not found then raise exception 'A private tag may reference a public alias'; end if;

  update public.tags set name = 'rls-test-forbidden-change' where id = public_tag;
  if found then raise exception 'A regular user should not change a public tag'; end if;
  delete from public.tags where id = public_tag;
  if found then raise exception 'A regular user should not delete a public tag'; end if;

  insert into public.taggings (tag_id, target_type, target_id, user_id)
    values (public_tag, 'video', sample_video, actor), (private_tag, 'video', sample_video, actor);
  begin
    insert into public.taggings (tag_id, target_type, target_id, user_id)
      values (public_tag, 'video', sample_video, other_actor);
    raise exception 'Users should not be able to record somebody else as the tagger';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.taggings (tag_id, target_type, target_id, user_id)
      values (public_tag, 'video', sample_channel, actor);
    raise exception 'A video tag must reference a video';
  exception when foreign_key_violation then null;
  end;

  insert into public.follows (user_id, channel_id) values (actor, sample_channel);
  insert into public.collections (user_id, kind, item_type, name)
    values (actor, 'folder', 'video', 'rls-test-folder') returning id into folder;
  insert into public.collections (user_id, kind, item_type, name, parent_id)
    values (actor, 'playlist', 'video', 'rls-test-playlist', folder) returning id into playlist;
  insert into public.collection_items (collection_id, target_id) values (playlist, sample_video);
  update public.collection_items set position = 2 where collection_id = playlist;
  if not found then raise exception 'Owner should be able to order their playlist'; end if;
  begin
    insert into public.collection_items (collection_id, target_id) values (playlist, sample_channel);
    raise exception 'A video playlist must not contain a channel';
  exception when foreign_key_violation then null;
  end;
  begin
    update public.collections set parent_id = folder where id = folder;
    raise exception 'A collection cannot contain itself';
  exception when check_violation then null;
  end;
  begin
    update public.collections set parent_id = playlist where id = folder;
    raise exception 'A playlist cannot be a parent folder';
  exception when check_violation or foreign_key_violation then null;
  end;
end;
$$;

-- Store test IDs outside the client role to attempt direct cross-user access.
reset role;
do $$
begin
  perform set_config('video_tags_test.private_tag', (
    select id::text from public.tags where name = 'rls-test-renamed-private-tag'
  ), true);
  perform set_config('video_tags_test.folder', (
    select id::text from public.collections where name = 'rls-test-folder'
  ), true);
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0010000-0000-0000-0000-000000000002';

do $$
declare
  actor uuid := 'd0010000-0000-0000-0000-000000000002';
  other_actor uuid := 'd0010000-0000-0000-0000-000000000001';
  sample_video uuid := 'd0010000-0000-0000-0000-000000000005';
  public_tag uuid := 'd0010000-0000-0000-0000-000000000006';
  private_tag uuid := current_setting('video_tags_test.private_tag')::uuid;
  foreign_folder uuid := current_setting('video_tags_test.folder')::uuid;
begin
  if exists (select 1 from public.tags where id = private_tag)
    or exists (select 1 from public.taggings where user_id = other_actor)
    or exists (select 1 from public.follows where user_id = other_actor)
    or exists (select 1 from public.collections where id = foreign_folder)
    or exists (select 1 from public.collection_items where target_id = sample_video)
  then
    raise exception 'Another user should not see private organization or per-user tag assignments';
  end if;
  delete from public.taggings where user_id = other_actor;
  if found then raise exception 'Another user should not delete a tag assignment'; end if;
  begin
    insert into public.taggings (tag_id, target_type, target_id, user_id)
      values (private_tag, 'video', sample_video, actor);
    raise exception 'Another user should not be able to assign a private tag';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.collections (user_id, kind, item_type, name, parent_id)
      values (actor, 'folder', 'video', 'rls-test-wrong-parent', foreign_folder);
    raise exception 'A folder cannot have another user''s parent';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.collection_items (collection_id, target_id)
      values (foreign_folder, sample_video);
    raise exception 'A user should not be able to write to a different user''s collection';
  exception when foreign_key_violation or insufficient_privilege then null;
  end;
  insert into public.taggings (tag_id, target_type, target_id, user_id)
    values (public_tag, 'video', sample_video, actor);
end;
$$;

set local role anon;
set local request.jwt.claim.sub = '';

do $$
declare
  public_tag uuid := 'd0010000-0000-0000-0000-000000000006';
  private_tag uuid := current_setting('video_tags_test.private_tag')::uuid;
begin
  if not exists (select 1 from public.videos where external_id = 'rls-test-video')
    or not exists (select 1 from public.public_tag_counts where tag_id = public_tag and tagging_count = 2)
    or exists (select 1 from public.public_tag_counts where tag_id = private_tag)
  then
    raise exception 'Visitors should see the catalogue and public counts only';
  end if;
  begin
    perform display_name from public.profiles;
    raise exception 'Visitors should not be able to list profile names';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.taggings;
    raise exception 'Visitors should not see per-user tag assignments';
  exception when insufficient_privilege then null;
  end;
  begin
    perform is_admin from public.profiles;
    raise exception 'The administrator flag should not be exposed';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'd0010000-0000-0000-0000-000000000003';

do $$
declare
  public_tag uuid := 'd0010000-0000-0000-0000-000000000006';
  private_tag uuid := current_setting('video_tags_test.private_tag')::uuid;
begin
  if public.catalog_admin() is distinct from true then
    raise exception 'Server-side administrator assignment should remain effective';
  end if;
  begin
    perform display_name from public.profiles;
    raise exception 'Application administrators cannot enumerate profiles';
  exception when insufficient_privilege then null;
  end;
  update public.tags set name = 'rls-test-renamed-public-tag' where id = public_tag;
  if not found then raise exception 'Administrator should be able to edit a public tag'; end if;
  delete from public.tags where id = private_tag;
  if found then raise exception 'Administrator should not delete a different user''s private tag'; end if;
end;
$$;

set local role service_role;
delete from public.videos where external_id = 'rls-test-video';

do $$
declare
  sample_video uuid := 'd0010000-0000-0000-0000-000000000005';
begin
  if exists (select 1 from public.taggings where target_id = sample_video)
    or exists (select 1 from public.collection_items where target_id = sample_video)
  then
    raise exception 'Deleting a target should clean up its assignments and collection items';
  end if;
end;
$$;

select '1..1';
select 'ok 1 - catalogue sharing, account isolation, profiles and target integrity';
rollback;
