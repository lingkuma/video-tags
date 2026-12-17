-- Run after all migrations. Both test accounts and snapshots roll back.
begin;

insert into auth.users (id) values
  ('d0020000-0000-0000-0000-000000000001'),
  ('d0020000-0000-0000-0000-000000000002');
update public.profiles set is_admin = true where id = 'd0020000-0000-0000-0000-000000000002';

set local role authenticated;
set local request.jwt.claim.sub = 'd0020000-0000-0000-0000-000000000001';
do $$
declare
  initial constant jsonb := '{"videos":[],"savedIds":[]}';
  edited constant jsonb := '{"videos":[],"savedIds":[],"authorNotes":[{"creator":"作者","description":"私人资料"}]}';
begin
  if public.save_account_library(auth.uid(), initial, 0) is distinct from 1 then
    raise exception 'Expected first save at revision 1';
  end if;
  if public.save_account_library(auth.uid(), edited, 1) is distinct from 2 then
    raise exception 'Expected update at revision 2';
  end if;
  for stale in 0..1 loop
    begin
      perform public.save_account_library(auth.uid(), initial, stale);
      raise exception 'Stale writes and concurrent creation must fail';
    exception when sqlstate 'PT409' then null;
    end;
  end loop;
  begin
    update public.account_libraries set snapshot = initial;
    raise exception 'Direct updates would bypass revision checks';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.account_libraries;
    raise exception 'Direct deletes must be denied';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_account_library(auth.uid(), '{"videos":null,"savedIds":[]}', 2);
    raise exception 'Invalid snapshots must be rejected';
  exception when check_violation then null;
  end;
  if not exists (
    select 1 from public.account_libraries where user_id = auth.uid() and revision = 2 and snapshot = edited
  ) then raise exception 'The owner should still see the last valid snapshot'; end if;
end;
$$;

-- Catalogue administration does not grant access to another user's library.
set local request.jwt.claim.sub = 'd0020000-0000-0000-0000-000000000002';
do $$
declare
  owner_id constant uuid := 'd0020000-0000-0000-0000-000000000001';
  initial constant jsonb := '{"videos":[],"savedIds":[]}';
begin
  if public.catalog_admin() is distinct from true
    or exists (select 1 from public.account_libraries where user_id = owner_id) then
    raise exception 'A catalogue administrator should not see private snapshots';
  end if;
  begin
    perform public.save_account_library(owner_id, initial, 2);
    raise exception 'The account from an earlier session must not be writable';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.account_libraries (user_id, snapshot, revision) values (auth.uid(), initial, 1);
    raise exception 'Direct inserts must be denied';
  exception when insufficient_privilege then null;
  end;
  perform public.save_account_library(auth.uid(), initial, 0);
  if (select count(*) from public.account_libraries) <> 1 then
    raise exception 'Each account must see only its own library';
  end if;
end;
$$;

set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  begin
    perform snapshot from public.account_libraries;
    raise exception 'Visitors must not read snapshots';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_account_library('d0020000-0000-0000-0000-000000000001', '{"videos":[],"savedIds":[]}', 2);
    raise exception 'Visitors must not write snapshots';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select '1..1';
select 'ok 1 - private library isolation, authenticated saves and revision conflicts';
rollback;
