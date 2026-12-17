create table public.account_libraries (
  user_id uuid primary key references auth.users (id) on delete cascade,
  snapshot jsonb not null,
  revision integer not null check (revision > 0),
  updated_at timestamptz not null default now(),
  constraint account_libraries_snapshot_shape check (
    jsonb_typeof(snapshot) = 'object'
    and case when jsonb_typeof(snapshot -> 'videos') = 'array'
      then jsonb_array_length(snapshot -> 'videos') <= 500 else false end
    and case when jsonb_typeof(snapshot -> 'savedIds') = 'array'
      then jsonb_array_length(snapshot -> 'savedIds') <= 500 else false end
  ),
  constraint account_libraries_snapshot_size check (
    octet_length(snapshot::text) <= 2097152
  )
);

alter table public.account_libraries enable row level security;
revoke all on public.account_libraries from public, anon, authenticated;
grant select on public.account_libraries to authenticated;
create policy account_libraries_read_own on public.account_libraries
  for select to authenticated
  using (user_id = (select auth.uid()));

-- The only write path for authenticated users. Comparing the revision inside
-- the statement prevents different browsers from overwriting each other's changes.
create function public.save_account_library(
  p_user_id uuid,
  p_snapshot jsonb,
  p_expected_revision integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_new_revision integer;
begin
  -- Bind the request to the original user's ID even if the active browser
  -- session changes before the SDK sends the request.
  if v_user_id is null or p_user_id is distinct from v_user_id then
    raise insufficient_privilege using message = 'Cannot save another account library';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    raise invalid_parameter_value using message = 'Invalid expected library revision';
  end if;

  if p_expected_revision = 0 then
    insert into public.account_libraries (user_id, snapshot, revision)
    values (v_user_id, p_snapshot, 1)
    on conflict (user_id) do nothing
    returning revision into v_new_revision;
  else
    update public.account_libraries
    set snapshot = p_snapshot, revision = revision + 1, updated_at = now()
    where user_id = v_user_id and revision = p_expected_revision
    returning revision into v_new_revision;
  end if;

  if v_new_revision is null then
    raise sqlstate 'PT409' using message = 'Account library revision conflict';
  end if;
  return v_new_revision;
end;
$$;

revoke all on function public.save_account_library(uuid, jsonb, integer)
  from public, anon, authenticated;
grant execute on function public.save_account_library(uuid, jsonb, integer)
  to authenticated;
