-- Match publish_work's normalization. Invalid legacy tags must not make an
-- entire page unreadable by clients validating the original catalogue schema.
create function video_tags_private.work_tag_name(raw_name text)
returns text language plpgsql immutable strict
set search_path = ''
as $$
declare
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  cleaned text;
begin
  if octet_length(raw_name) > 256 then return null; end if;
  cleaned := btrim(normalize(raw_name, NFKC), whitespace);
  if video_tags_private.utf16_length(cleaned) between 1 and 24
    and cleaned !~ '[[:cntrl:]]' then return cleaned; end if;
  return null;
end;
$$;

-- Keep the publisher's original order and spelling. A deleted publisher's
-- remaining public labels count once but never belong to the current viewer.
create function video_tags_private.work_tags(video uuid, labels text[], publisher uuid, actor uuid)
returns table (name text, people bigint, mine boolean, position_no bigint)
language sql stable
set search_path = ''
as $$
  with assignments as (
    select video_tags_private.work_tag_name(s.label) as label, publisher as person, s.pos
    from unnest(labels) with ordinality as s(label, pos)
    union all
    select video_tags_private.work_tag_name(t.name), g.user_id, null::bigint
    from public.taggings g
    join public.tags t on t.id = g.tag_id and t.scope = 'public'
    where g.target_type = 'video' and g.target_id = video
  )
  select (array_agg(a.label order by a.pos, a.label))[1],
         count(distinct a.person) + bool_or(a.person is null)::integer,
         coalesce(bool_or(a.person = actor), false), min(a.pos)
  from assignments a
  where a.label is not null
  group by lower(a.label);
$$;

-- The original RLS policy permits direct public taggings. Enforce the same
-- cap there too, while leaving channel tags and private assignments alone.
create function video_tags_private.check_work_tag()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare
  label text;
  work public.videos%rowtype;
begin
  select video_tags_private.work_tag_name(t.name) into label
    from public.tags t where t.id = new.tag_id and t.scope = 'public';
  if not found then return new; end if;
  if label is null then
    raise invalid_parameter_value using message = 'Invalid public tag';
  end if;
  select * into work from public.videos where id = new.target_id for no key update;
  if not found then raise foreign_key_violation using message = 'Unknown video'; end if;
  if work.removed_at is not null then
    raise sqlstate 'PT410' using message = 'This work was removed';
  end if;
  if exists (
    select 1 from video_tags_private.work_tags(work.id, work.catalog_tags, null, null)
    offset 20
  ) then
    raise invalid_parameter_value using message = 'Too many public tags';
  end if;
  return new;
end;
$$;

create trigger check_work_tag after insert on public.taggings
for each row when (new.target_type = 'video')
execute function video_tags_private.check_work_tag();

revoke all on function video_tags_private.work_tag_name(text),
  video_tags_private.work_tags(uuid, text[], uuid, uuid),
  video_tags_private.check_work_tag() from public, anon, authenticated, service_role;

create function public.set_work_tag(p_work_id text, p_tag text, p_enabled boolean)
returns void language plpgsql security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  label text := video_tags_private.work_tag_name(p_tag);
  work public.videos%rowtype;
  chosen_id uuid;
  published_label boolean;
begin
  if actor is null then
    raise insufficient_privilege using message = 'Sign in to tag a work';
  end if;
  if p_work_id is null or p_work_id collate "C" !~ '^(youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$'
    or label is null or p_enabled is null then
    raise invalid_parameter_value using message = 'Invalid work tag';
  end if;

  -- Serialize edits to this work with each other and with soft removal.
  select * into work from public.videos
    where platform = split_part(p_work_id, '-', 1)
      and external_id = substr(p_work_id, strpos(p_work_id, '-') + 1)
    for no key update;
  if not found then raise sqlstate 'PT404' using message = 'Unknown work'; end if;
  if work.removed_at is not null then
    raise sqlstate 'PT410' using message = 'This work was removed';
  end if;

  published_label := exists (
    select 1 from video_tags_private.publishers p
    cross join unnest(work.catalog_tags) as s(name)
    where p.video_id = work.id and p.user_id = actor and lower(s.name) = lower(label)
  );
  if not p_enabled then
    if published_label then
      update public.videos set catalog_tags = array(
        select s.name from unnest(work.catalog_tags) with ordinality as s(name, pos)
        where lower(s.name) <> lower(label) order by s.pos
      ) where id = work.id;
    end if;
    delete from public.taggings g using public.tags t
      where g.target_type = 'video' and g.target_id = work.id and g.user_id = actor
        and t.id = g.tag_id and t.scope = 'public'
        and lower(video_tags_private.work_tag_name(t.name)) = lower(label);
    return;
  end if;
  if published_label then return; end if;

  insert into public.tags (name, scope) values (label, 'public')
    on conflict (lower(name)) where scope = 'public' do nothing;
  select id into strict chosen_id from public.tags
    where scope = 'public' and lower(name) = lower(label) for share;
  insert into public.taggings (tag_id, target_type, target_id, user_id)
    values (chosen_id, 'video', work.id, actor)
    on conflict (tag_id, target_type, target_id, user_id) do nothing;
end;
$$;
revoke all on function public.set_work_tag(text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_work_tag(text, text, boolean) to authenticated;

-- Page before aggregating. Keep the original columns intact for older clients.
drop function public.read_catalog(integer, integer);
create function public.read_catalog(p_offset integer, p_limit integer)
returns table (work_id text, title text, creator text, tags text[], mine boolean, uploader text,
               image text, tag_details jsonb)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 500 then
    raise invalid_parameter_value using message = 'Invalid catalogue page';
  end if;
  return query
    with page as (
      select v.platform || '-' || v.external_id as work_id,
             coalesce(nullif(v.title, ''), v.external_id) as title,
             v.creator, v.catalog_tags, p.user_id, profile.display_name,
             coalesce(v.thumbnail_url, '') as image, v.created_at, v.id, 0 as sample_number
      from public.videos v
      left join video_tags_private.publishers p on p.video_id = v.id
      left join public.profiles profile on profile.id = p.user_id
      where v.removed_at is null
        and ((v.platform = 'youtube' and v.external_id collate "C" ~ '^[A-Za-z0-9_-]{11}$')
          or (v.platform = 'bilibili' and v.external_id collate "C" ~ '^BV[A-Za-z0-9]{10}$'))
      union all
      select 'demo-' || n, '', '', '{}'::text[], null::uuid, null::text, '', '-infinity'::timestamptz, null::uuid, n
      from generate_series(1, 6) n
      where not exists (
        select 1 from video_tags_private.removed_samples s where s.work_id = 'demo-' || n
      )
      order by created_at desc, id desc nulls last, sample_number
      limit p_limit offset p_offset
    )
    select w.work_id, w.title, w.creator, coalesce(merged.names, '{}'::text[]),
           coalesce(w.user_id = actor, false), video_tags_private.visible_nickname(w.display_name),
           w.image, coalesce(merged.details, '[]'::jsonb)
    from page w
    cross join lateral (
      select array_agg(t.name order by t.position_no, t.name) as names,
             jsonb_agg(jsonb_build_object('name', t.name, 'count', t.people, 'mine', t.mine)
                       order by t.position_no, t.name) as details
      from (
        select * from video_tags_private.work_tags(w.id, w.catalog_tags, w.user_id, actor)
        order by position_no, name limit 20
      ) t
    ) merged
    order by w.created_at desc, w.id desc nulls last, w.sample_number;
end;
$$;
revoke all on function public.read_catalog(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.read_catalog(integer, integer) to anon, authenticated;
