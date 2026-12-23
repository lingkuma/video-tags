-- Only public catalogue writes reach public.videos. Keep the generated labels
-- separate from all human assignments, their ownership and their limits.
create table video_tags_private.ai_classifications (
  video_id uuid primary key references public.videos(id) on delete cascade,
  work_id text not null unique,
  categories text[] not null default '{}',
  manual_categories text[],
  ai_tags text[] not null default '{}',
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed')),
  attempts smallint not null default 0 check (attempts between 0 and 4),
  lease uuid,
  -- For a running job this is the lease expiry, otherwise the retry time.
  next_run_at timestamptz not null default clock_timestamp(),
  last_error text,
  check ((status = 'running') = (lease is not null))
);
create index ai_classifications_due on video_tags_private.ai_classifications(next_run_at, video_id)
  where status in ('queued', 'running');
create table video_tags_private.ai_tickets (
  ticket uuid primary key default gen_random_uuid(),
  expires_at timestamptz not null default clock_timestamp() + interval '90 seconds'
);
alter table video_tags_private.ai_classifications enable row level security;
alter table video_tags_private.ai_tickets enable row level security;
revoke all on video_tags_private.ai_classifications, video_tags_private.ai_tickets
  from public, anon, authenticated, service_role;

-- No historical scan. A later title correction or soft removal invalidates
-- any in-flight lease in the same transaction as the catalogue change.
create function video_tags_private.queue_ai_classification()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  label text := btrim(new.title);
begin
  if tg_op = 'UPDATE' then
    if (old.title, old.removed_at, old.platform, old.external_id)
        is not distinct from (new.title, new.removed_at, new.platform, new.external_id) then
      return new;
    end if;
    delete from video_tags_private.ai_classifications where video_id = new.id;
  end if;
  if new.removed_at is null and label is not null
    and label not in ('', '未填写标题', new.external_id,
                      'YouTube ' || new.external_id, '哔哩哔哩 ' || new.external_id)
    and video_tags_private.utf16_length(label) <= 120 and label !~ '[[:cntrl:]]'
    and ((new.platform = 'youtube' and new.external_id collate "C" ~ '^[A-Za-z0-9_-]{11}$')
      or (new.platform = 'bilibili' and new.external_id collate "C" ~ '^BV[A-Za-z0-9]{10}$'))
  then
    insert into video_tags_private.ai_classifications(video_id, work_id)
      values (new.id, new.platform || '-' || new.external_id);
  end if;
  return new;
end;
$$;
revoke all on function video_tags_private.queue_ai_classification()
  from public, anon, authenticated, service_role;
create trigger queue_ai_classification
  after insert or update of title, removed_at, platform, external_id on public.videos
  for each row execute function video_tags_private.queue_ai_classification();

-- The hosted scheduler supplies the Edge Function URL. A request contains
-- only a single-use ticket. No cron job or network call is needed on insert.
create function video_tags_private.dispatch_ai_classifications(p_url text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  nonce uuid;
begin
  if not pg_try_advisory_xact_lock(6017, 0) then return null; end if;
  delete from video_tags_private.ai_tickets where expires_at <= statement_timestamp();
  -- A worker that never returned on the final attempt must also stop polling.
  update video_tags_private.ai_classifications
    set status = 'failed', lease = null, last_error = 'lease_expired'
    where status = 'running' and attempts >= 4 and next_run_at <= statement_timestamp();
  if exists (select 1 from video_tags_private.ai_tickets) or not exists (
    select 1 from video_tags_private.ai_classifications
    where status in ('queued', 'running') and next_run_at <= statement_timestamp() and attempts < 4
  ) then return null; end if;
  insert into video_tags_private.ai_tickets default values returning ticket into nonce;
  return net.http_post(
    url := p_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-ai-ticket', nonce),
    body := '{}'::jsonb, timeout_milliseconds := 90000
  );
end;
$$;
revoke all on function video_tags_private.dispatch_ai_classifications(text)
  from public, anon, authenticated, service_role;

create function public.take_ai_ticket(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  batch jsonb;
begin
  delete from video_tags_private.ai_tickets
    where ticket = p_ticket and expires_at > clock_timestamp();
  if not found then return null; end if;

  with due as (
    select a.video_id, btrim(v.title) as title
    from video_tags_private.ai_classifications a
    join public.videos v on v.id = a.video_id and v.removed_at is null
    where a.status in ('queued', 'running') and a.next_run_at <= statement_timestamp()
      and a.attempts < 4
    order by a.next_run_at, a.video_id
    limit 10 for update of a skip locked
  ), claimed as (
    update video_tags_private.ai_classifications a
      set status = 'running', attempts = a.attempts + 1, lease = gen_random_uuid(),
          next_run_at = clock_timestamp() + interval '180 seconds'
      from due where a.video_id = due.video_id
      returning a.video_id, due.title, a.lease
  )
  select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) into batch from claimed c;
  return batch;
end;
$$;

create function public.finish_ai_classification(
  p_video_id uuid, p_lease uuid, p_categories text[], p_ai_tags text[], p_error text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  labels text[];
begin
  if p_error is not null then
    if p_error collate "C" !~ '^[a-z0-9_]{1,48}$' then
      raise invalid_parameter_value using message = 'Invalid classification error';
    end if;
    update video_tags_private.ai_classifications
      set status = case when attempts >= 4 then 'failed' else 'queued' end,
          lease = null, last_error = p_error,
          next_run_at = clock_timestamp() + case attempts when 1 then interval '1 minute'
            when 2 then interval '5 minutes' else interval '15 minutes' end
      where video_id = p_video_id and lease = p_lease and status = 'running'
        and next_run_at > clock_timestamp();
    return found;
  end if;

  if p_categories is null or cardinality(p_categories) not between 1 and 2
    or array_ndims(p_categories) > 1 or p_ai_tags is null
    or cardinality(p_ai_tags) > 6 or array_ndims(p_ai_tags) > 1 then
    raise invalid_parameter_value using message = 'Invalid classification size';
  end if;
  labels := p_categories || p_ai_tags;
  if exists (
    select 1 from unnest(labels) t(name)
    where t.name is null or video_tags_private.work_tag_name(t.name) is distinct from t.name
  ) or (select count(distinct lower(t.name)) from unnest(labels) t(name)) <> cardinality(labels) then
    raise invalid_parameter_value using message = 'Invalid or duplicate classification label';
  end if;
  update video_tags_private.ai_classifications
    set categories = p_categories, ai_tags = p_ai_tags, status = 'completed',
        lease = null, last_error = null
    where video_id = p_video_id and lease = p_lease and status = 'running'
      and next_run_at > clock_timestamp();
  return found;
end;
$$;
revoke all on function public.take_ai_ticket(uuid),
  public.finish_ai_classification(uuid, uuid, text[], text[], text)
  from public, anon, authenticated, service_role;
grant execute on function public.take_ai_ticket(uuid),
  public.finish_ai_classification(uuid, uuid, text[], text[], text) to service_role;

-- Preserve the same page order, notes, human tags and attribution as 0014.
drop function public.read_catalog(integer, integer);
create function public.read_catalog(p_offset integer, p_limit integer)
returns table (work_id text, title text, creator text, tags text[], mine boolean,
               uploader text, image text, tag_details jsonb, note text,
               categories text[], ai_tags text[], ai_pending boolean, categories_manual boolean)
language sql stable security definer set search_path = ''
as $$
  select c.work_id, c.title, c.creator, c.tags, c.mine, c.uploader, c.image,
         c.tag_details, coalesce(n.body, ''),
         coalesce(a.manual_categories, a.categories, '{}'::text[]), coalesce(a.ai_tags, '{}'::text[]),
         coalesce(a.status in ('queued', 'running'), false), a.manual_categories is not null
  from video_tags_private.read_catalog(p_offset, p_limit) with ordinality c
  left join video_tags_private.work_notes n on n.work_id = c.work_id
  left join video_tags_private.ai_classifications a on a.work_id = c.work_id
  order by c.ordinality;
$$;
revoke all on function public.read_catalog(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.read_catalog(integer, integer) to anon, authenticated;
