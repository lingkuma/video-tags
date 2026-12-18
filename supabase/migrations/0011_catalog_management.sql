-- Imported history and watch-only subscriptions both lead to public writes.
-- Keep the existing validation, leases, progress and retry logic behind
-- restricted entry points. Never accept an administrator flag from a client.
alter function public.start_channel_import(text, text, boolean) set schema video_tags_private;
alter function public.control_channel_import(uuid, text) set schema video_tags_private;
alter function public.claim_channel_import() set schema video_tags_private;
alter function public.finish_channel_page(uuid, uuid, jsonb) set schema video_tags_private;
alter function public.fail_channel_import(uuid, uuid, text, boolean) set schema video_tags_private;
revoke all on function video_tags_private.start_channel_import(text, text, boolean),
  video_tags_private.control_channel_import(uuid, text), video_tags_private.claim_channel_import(),
  video_tags_private.finish_channel_page(uuid, uuid, jsonb),
  video_tags_private.fail_channel_import(uuid, uuid, text, boolean)
  from public, anon, authenticated, service_role;

create function video_tags_private.require_catalog_admin()
returns void language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.profiles where id = (select auth.uid()) and is_admin for share;
  if not found then raise insufficient_privilege using message = 'Administrator access required'; end if;
end;
$$;

create function public.start_channel_import(p_platform text, p_channel text, p_watch_only boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.require_catalog_admin();
  return video_tags_private.start_channel_import(p_platform, p_channel, p_watch_only);
end;
$$;

create function public.control_channel_import(p_id uuid, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.require_catalog_admin();
  perform video_tags_private.control_channel_import(p_id, p_action);
end;
$$;

create or replace function public.list_channel_imports()
returns table(id uuid, platform text, channel text, name text, status text,
              total integer, added integer, skipped integer, error text, updated_at timestamptz,
              channel_id uuid, watch_only boolean, retry_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select j.id, j.platform, j.channel, j.name, j.status, j.total, j.added, j.skipped, j.error,
         j.updated_at, j.channel_id, j.kind = 'watch', case when j.status = 'retry' then j.next_run_at end
  from video_tags_private.channel_imports j
  where (select video_tags_private.is_admin()) and j.user_id = (select auth.uid())
  order by (j.status in ('queued','retry','running')) desc, j.updated_at desc, j.id
  limit 30;
$$;

-- Existing follows and read receipts stay intact. Only a current administrator
-- can authorize a shared scan, either by actively following the channel or by
-- having completed a full import with an established update watermark.
create index channel_imports_completed_channel on video_tags_private.channel_imports(channel_id, user_id)
  where kind = 'import' and status = 'completed';
create function video_tags_private.channel_poll_sponsor(p_channel_id uuid)
returns table(admin_id uuid, follower_id uuid) language sql stable set search_path = ''
as $$
  select p.id, f.user_id from public.follows f
    join public.profiles p on p.id = f.user_id and p.is_admin
    where f.channel_id = p_channel_id
  union all
  select p.id, f.user_id from video_tags_private.channel_imports i
    join public.profiles p on p.id = i.user_id and p.is_admin
    join public.channels c on c.id = i.channel_id and c.last_checked_at is not null
    join public.follows f on f.channel_id = c.id
    where i.channel_id = p_channel_id and i.kind = 'import' and i.status = 'completed'
  limit 1;
$$;

-- Retain task history, page cursors, follows and videos. Invalidate only active
-- leases/queue entries that no longer have an authorized account behind them.
create function video_tags_private.cancel_unmanaged_imports()
returns void language sql set search_path = ''
as $$
  update video_tags_private.channel_imports j
    set status = 'cancelled', error = 'admin_required', lease = null, lease_until = null,
        updated_at = clock_timestamp()
    where j.status in ('queued', 'running', 'retry') and case when j.kind = 'poll'
      then not exists (select 1 from video_tags_private.channel_poll_sponsor(j.channel_id))
      else not exists (select 1 from public.profiles p where p.id = j.user_id and p.is_admin)
    end;
$$;
select video_tags_private.cancel_unmanaged_imports();

create or replace function video_tags_private.queue_due_channels()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  started timestamptz := clock_timestamp();
begin
  if not pg_try_advisory_xact_lock(6008, 0) then return; end if;
  perform video_tags_private.cancel_unmanaged_imports();
  -- As in 0007, recycle finished poll jobs after the one-hour cooldown.
  delete from video_tags_private.channel_imports p
    where p.kind = 'poll' and p.status in ('completed','failed','cancelled')
      and p.updated_at < started - interval '1 hour';
  insert into video_tags_private.channel_imports(kind, platform, channel, channel_id, name)
    select 'poll', c.platform, c.external_id, c.id, coalesce(c.title, c.external_id)
    from public.channels c
    where (c.last_checked_at is null or c.last_checked_at <= started - interval '1 hour')
      and not exists (select 1 from video_tags_private.channel_imports i
        where i.channel_id = c.id and i.kind = 'poll')
      and exists (select 1 from video_tags_private.channel_poll_sponsor(c.id))
    order by c.last_checked_at nulls first, c.id limit 100
    on conflict do nothing;
end;
$$;

create function public.claim_channel_import()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform video_tags_private.cancel_unmanaged_imports();
  return video_tags_private.claim_channel_import();
end;
$$;

-- The provider request runs outside the transaction. Recheck the live role
-- and follow, including for work leased before this migration or a demotion.
create function video_tags_private.authorized_channel_lease(p_id uuid, p_lease uuid)
returns boolean language plpgsql set search_path = ''
as $$
declare
  job video_tags_private.channel_imports%rowtype;
begin
  select * into job from video_tags_private.channel_imports
    where id = p_id and status = 'running' and lease = p_lease and lease_until > clock_timestamp()
    for update;
  if not found then return false; end if;
  if job.kind = 'poll' then
    perform 1 from video_tags_private.channel_poll_sponsor(job.channel_id) s
      join public.profiles p on p.id = s.admin_id and p.is_admin
      join public.follows f on f.user_id = s.follower_id and f.channel_id = job.channel_id
      for share of p, f;
  else
    perform 1 from public.profiles where id = job.user_id and is_admin for share;
  end if;
  if found then return true; end if;
  update video_tags_private.channel_imports set status = 'cancelled', error = 'admin_required',
    lease = null, lease_until = null, updated_at = clock_timestamp() where id = p_id;
  return false;
end;
$$;

create function public.finish_channel_page(p_id uuid, p_lease uuid, p_page jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not video_tags_private.authorized_channel_lease(p_id, p_lease) then return false; end if;
  return video_tags_private.finish_channel_page(p_id, p_lease, p_page);
end;
$$;

create function public.fail_channel_import(p_id uuid, p_lease uuid, p_error text, p_retryable boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if video_tags_private.authorized_channel_lease(p_id, p_lease) then
    perform video_tags_private.fail_channel_import(p_id, p_lease, p_error, p_retryable);
  end if;
end;
$$;

-- This is a channel association, not proof of original import provenance:
-- an import can attach a channel to an already published work.
create function public.list_catalog_channels(p_offset integer, p_limit integer)
returns table(work_id text, channel_id text, channel_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not video_tags_private.is_admin() then
    raise insufficient_privilege using message = 'Administrator access required';
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 500 then
    raise invalid_parameter_value using message = 'Invalid channel page';
  end if;
  return query
    select v.platform || '-' || v.external_id, c.platform || '-' || c.external_id,
           coalesce(nullif(btrim(c.title), ''), c.external_id)
    from public.videos v join public.channels c on c.id = v.channel_id
    where v.removed_at is null and (
      (c.platform = 'youtube' and c.external_id collate "C" ~ '^UC[A-Za-z0-9_-]{22}$') or
      (c.platform = 'bilibili' and c.external_id collate "C" ~ '^[1-9][0-9]{0,18}$'))
    and (
      (v.platform = 'youtube' and v.external_id collate "C" ~ '^[A-Za-z0-9_-]{11}$') or
      (v.platform = 'bilibili' and v.external_id collate "C" ~ '^BV[A-Za-z0-9]{10}$'))
    order by (v.platform || '-' || v.external_id) collate "C" limit p_limit offset p_offset;
end;
$$;

-- Accept exactly the selection shown to the administrator. Never reinterpret
-- a free-text filter or silently remove later additions matching that filter.
create function public.remove_works(p_work_ids text[], p_expected_user_id uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  selected uuid[];
  samples text[];
  affected integer;
  affected_samples integer;
begin
  perform video_tags_private.require_catalog_admin();
  if p_expected_user_id is distinct from auth.uid() then
    raise sqlstate 'PT409' using message = 'account_changed';
  end if;
  if p_work_ids is null or cardinality(p_work_ids) not between 1 and 10000
    or array_ndims(p_work_ids) is distinct from 1 then
    raise invalid_parameter_value using message = 'Invalid selection size';
  end if;
  if exists (select 1 from unnest(p_work_ids) w where w is null
    or w collate "C" !~ '^(demo-[1-6]|youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$')
    or (select count(distinct w collate "C") from unnest(p_work_ids) w) <> cardinality(p_work_ids)
    then raise invalid_parameter_value using message = 'Invalid or duplicate work ID'; end if;

  samples := array(select w from unnest(p_work_ids) w where w like 'demo-%' order by w);
  -- Acquire overlapping batches in a stable order. Existing tombstones are
  -- valid selections but do not count as newly removed.
  selected := array(
    select v.id from unnest(p_work_ids) w
    join public.videos v on v.platform = split_part(w, '-', 1)
      and v.external_id = substr(w, strpos(w, '-') + 1)
    order by v.id for no key update of v
  );
  if cardinality(selected) + cardinality(samples) <> cardinality(p_work_ids) then
    raise sqlstate 'PT404' using message = 'Unknown work';
  end if;
  update public.videos set removed_at = clock_timestamp()
    where id = any(selected) and removed_at is null;
  get diagnostics affected = row_count;
  insert into video_tags_private.removed_samples(work_id) select unnest(samples)
    on conflict (work_id) do nothing;
  get diagnostics affected_samples = row_count;
  return affected + affected_samples;
end;
$$;

revoke all on function video_tags_private.require_catalog_admin(),
  video_tags_private.channel_poll_sponsor(uuid), video_tags_private.cancel_unmanaged_imports(),
  video_tags_private.authorized_channel_lease(uuid, uuid), video_tags_private.queue_due_channels()
  from public, anon, authenticated, service_role;
revoke all on function public.start_channel_import(text, text, boolean),
  public.control_channel_import(uuid, text), public.list_channel_imports(), public.claim_channel_import(),
  public.finish_channel_page(uuid, uuid, jsonb), public.fail_channel_import(uuid, uuid, text, boolean),
  public.list_catalog_channels(integer, integer), public.remove_works(text[], uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.start_channel_import(text, text, boolean), public.control_channel_import(uuid, text),
  public.list_channel_imports(), public.list_catalog_channels(integer, integer), public.remove_works(text[], uuid)
  to authenticated;
grant execute on function public.claim_channel_import(), public.finish_channel_page(uuid, uuid, jsonb),
  public.fail_channel_import(uuid, uuid, text, boolean) to service_role;
