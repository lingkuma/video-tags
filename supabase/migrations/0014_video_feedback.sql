-- Catalogue keys cover imported videos, individual uploads and the six samples.
-- Keep personal reviews entirely out of catalogue pages and direct table reads.
create table video_tags_private.work_notes (
  work_id text primary key,
  body text not null check (video_tags_private.utf16_length(body) between 1 and 500)
);
create table video_tags_private.work_reviews (
  work_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  visibility text not null check (visibility in ('public', 'private')),
  body text not null check (video_tags_private.utf16_length(body) between 1 and 2000),
  updated_at timestamptz not null default now(),
  primary key (work_id, user_id, visibility)
);
create index work_reviews_user on video_tags_private.work_reviews(user_id);
alter table video_tags_private.work_notes enable row level security;
alter table video_tags_private.work_reviews enable row level security;
revoke all on video_tags_private.work_notes, video_tags_private.work_reviews
  from public, anon, authenticated, service_role;

-- Preserve the existing pagination, tag aggregation and attribution logic.
alter function public.read_catalog(integer, integer) set schema video_tags_private;
revoke all on function video_tags_private.read_catalog(integer, integer)
  from public, anon, authenticated, service_role;
create function public.read_catalog(p_offset integer, p_limit integer)
returns table (work_id text, title text, creator text, tags text[], mine boolean,
               uploader text, image text, tag_details jsonb, note text)
language sql stable security definer set search_path = ''
as $$
  select c.work_id, c.title, c.creator, c.tags, c.mine, c.uploader, c.image,
         c.tag_details, coalesce(n.body, '')
  from video_tags_private.read_catalog(p_offset, p_limit) with ordinality c
  left join video_tags_private.work_notes n on n.work_id = c.work_id
  order by c.ordinality;
$$;

-- Resolve against the live catalogue. Lock real videos on writes to serialize
-- with remove_work and remove_works. Samples have no publisher or video row.
create function video_tags_private.feedback_target(work_key text, writing boolean)
returns uuid language plpgsql set search_path = ''
as $$
declare
  target uuid;
  removed timestamptz;
begin
  if work_key collate "C" ~ '^demo-[1-6]$' then
    if exists (select 1 from video_tags_private.removed_samples s where s.work_id = work_key) then
      raise sqlstate 'PT410' using message = 'This work was removed';
    end if;
    return null;
  end if;
  if work_key is null or work_key collate "C" !~ '^(youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$' then
    raise invalid_parameter_value using message = 'Invalid work ID';
  end if;
  select v.id, v.removed_at into target, removed from public.videos v
    where v.platform = split_part(work_key, '-', 1)
      and v.external_id = substr(work_key, strpos(work_key, '-') + 1);
  if not found then raise sqlstate 'PT404' using message = 'Unknown work'; end if;
  if writing then
    select v.removed_at into strict removed from public.videos v where v.id = target for share;
  end if;
  if removed is not null then raise sqlstate 'PT410' using message = 'This work was removed'; end if;
  return target;
end;
$$;

create function video_tags_private.feedback_body(value text, max_length integer)
returns text language plpgsql immutable set search_path = ''
as $$
declare
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  cleaned text;
begin
  if value is null or octet_length(value) > max_length * 4 then
    raise invalid_parameter_value using message = 'Invalid feedback';
  end if;
  cleaned := btrim(value, whitespace);
  if video_tags_private.utf16_length(cleaned) > max_length then
    raise invalid_parameter_value using message = 'Feedback too long';
  end if;
  return cleaned;
end;
$$;
revoke all on function video_tags_private.feedback_target(text, boolean),
  video_tags_private.feedback_body(text, integer) from public, anon, authenticated, service_role;

create function public.set_work_note(p_work_id text, p_note text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  target uuid;
  cleaned text;
begin
  if actor is null then raise insufficient_privilege using message = 'Sign in required'; end if;
  target := video_tags_private.feedback_target(p_work_id, true);
  if not exists (
    select 1 from video_tags_private.publishers p where p.video_id = target and p.user_id = actor
  ) then
    perform video_tags_private.require_catalog_admin();
  end if;
  cleaned := video_tags_private.feedback_body(p_note, 500);
  if cleaned = '' then
    delete from video_tags_private.work_notes where work_id = p_work_id;
  else
    insert into video_tags_private.work_notes(work_id, body) values (p_work_id, cleaned)
      on conflict (work_id) do update set body = excluded.body;
  end if;
end;
$$;

create function public.set_work_review(p_work_id text, p_visibility text, p_body text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  cleaned text;
begin
  if actor is null then raise insufficient_privilege using message = 'Sign in required'; end if;
  if p_visibility is null or p_visibility not in ('public', 'private') then
    raise invalid_parameter_value using message = 'Invalid review visibility';
  end if;
  cleaned := video_tags_private.feedback_body(p_body, 2000);
  perform video_tags_private.feedback_target(p_work_id, true);
  if cleaned = '' then
    delete from video_tags_private.work_reviews
      where work_id = p_work_id and user_id = actor and visibility = p_visibility;
  else
    insert into video_tags_private.work_reviews(work_id, user_id, visibility, body)
      values (p_work_id, actor, p_visibility, cleaned)
      on conflict (work_id, user_id, visibility) do update
      set body = excluded.body, updated_at = clock_timestamp();
  end if;
end;
$$;

create function public.list_work_reviews(p_work_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  perform video_tags_private.feedback_target(p_work_id, false);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'body', r.body,
      'visibility', r.visibility,
      'author', coalesce(video_tags_private.visible_nickname(p.display_name), ''),
      'mine', coalesce(r.user_id = actor, false),
      'updatedAt', r.updated_at
    ) order by r.updated_at desc, r.user_id, r.visibility), '[]'::jsonb)
    from video_tags_private.work_reviews r
    left join public.profiles p on p.id = r.user_id
    where r.work_id = p_work_id and (r.visibility = 'public' or r.user_id = actor)
  );
end;
$$;

revoke all on function public.read_catalog(integer, integer), public.list_work_reviews(text),
  public.set_work_note(text, text), public.set_work_review(text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.read_catalog(integer, integer), public.list_work_reviews(text)
  to anon, authenticated;
grant execute on function public.set_work_note(text, text), public.set_work_review(text, text, text)
  to authenticated;
