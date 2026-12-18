-- Only the Edge Function can exchange credentials for a short-lived upload.
-- Browser sessions may manage their own settings but cannot choose an uploader.
create table video_tags_private.upload_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  version_id uuid not null default gen_random_uuid(),
  key_digest bytea not null unique,
  prefix text not null,
  created_at timestamptz not null default clock_timestamp(),
  last_used_at timestamptz
);

create table video_tags_private.telegram_bindings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  telegram_id bigint not null unique check (telegram_id between 1 and 4503599627370495),
  version_id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  linked_at timestamptz not null default clock_timestamp()
);

-- One outstanding link per sender. Neither chat history nor email is stored.
create table video_tags_private.telegram_links (
  telegram_id bigint primary key check (telegram_id between 1 and 4503599627370495),
  token_digest bytea not null unique,
  name text not null check (length(name) between 1 and 200),
  expires_at timestamptz not null
);
create index telegram_links_expiry on video_tags_private.telegram_links(expires_at);

create table video_tags_private.telegram_updates (
  update_id bigint primary key check (update_id >= 0),
  claimed_at timestamptz not null default clock_timestamp()
);
create index telegram_updates_age on video_tags_private.telegram_updates(claimed_at);

create table video_tags_private.upload_tickets (
  ticket_digest bytea primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null check (source in ('api', 'telegram')),
  version_id uuid not null,
  visibility text not null check (visibility in ('public', 'private')),
  expires_at timestamptz not null default clock_timestamp() + interval '90 seconds'
);
create index upload_tickets_expiry on video_tags_private.upload_tickets(expires_at);
create index upload_tickets_owner on video_tags_private.upload_tickets(user_id);

alter table video_tags_private.upload_keys enable row level security;
alter table video_tags_private.telegram_bindings enable row level security;
alter table video_tags_private.telegram_links enable row level security;
alter table video_tags_private.telegram_updates enable row level security;
alter table video_tags_private.upload_tickets enable row level security;
revoke all on video_tags_private.upload_keys, video_tags_private.telegram_bindings,
  video_tags_private.telegram_links, video_tags_private.telegram_updates,
  video_tags_private.upload_tickets from public, anon, authenticated, service_role;

-- PostgreSQL's built-in cryptographically random UUIDs and SHA-256 avoid
-- requiring a particular extension schema. Never return a stored credential.
create function video_tags_private.upload_secret()
returns text language sql volatile set search_path = ''
as $$
  select encode(sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())
    || uuid_send(gen_random_uuid())), 'hex');
$$;

create function video_tags_private.upload_account_active(p_user_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_user_id and nullif(u.email, '') is not null
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
  );
$$;

-- The expected ID is a stale-tab guard only. Identity always comes from Auth.
create function video_tags_private.upload_actor(p_expected_user_id uuid, p_verify boolean)
returns uuid language plpgsql stable set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or actor is distinct from p_expected_user_id then
    raise sqlstate 'PT409' using message = 'account_changed';
  end if;
  if p_verify and not video_tags_private.upload_account_active(actor) then
    raise sqlstate 'PT403' using message = 'email_unverified';
  end if;
  return actor;
end;
$$;

create function public.external_upload_settings()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'apiKey', (select jsonb_build_object('prefix', k.prefix, 'createdAt', k.created_at,
                       'lastUsedAt', k.last_used_at)
               from video_tags_private.upload_keys k where k.user_id = (select auth.uid())),
    'telegram', (select jsonb_build_object('id', b.telegram_id::text, 'name', b.name,
                        'visibility', b.visibility, 'linkedAt', b.linked_at)
                 from video_tags_private.telegram_bindings b where b.user_id = (select auth.uid()))
  );
$$;

create function public.rotate_upload_key(p_expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := video_tags_private.upload_actor(p_expected_user_id, true);
  secret text := 'vt_' || video_tags_private.upload_secret();
begin
  insert into video_tags_private.upload_keys (user_id, key_digest, prefix)
    values (actor, sha256(convert_to(secret, 'UTF8')), left(secret, 11))
    on conflict (user_id) do update set key_digest = excluded.key_digest,
      prefix = excluded.prefix, version_id = excluded.version_id,
      created_at = excluded.created_at, last_used_at = null;
  return jsonb_build_object('key', secret);
end;
$$;

create function public.revoke_upload_key(p_expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := video_tags_private.upload_actor(p_expected_user_id, false);
begin
  delete from video_tags_private.upload_keys where user_id = actor;
  return true;
end;
$$;

-- Telegram retries occasionally arrive out of order. Deduplicate by update_id,
-- not a high-water mark. Expiry is demand-driven; no polling job is needed.
create function public.claim_telegram_update(p_update_id bigint)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if p_update_id is null or p_update_id < 0 then return false; end if;
  delete from video_tags_private.telegram_updates
    where claimed_at < statement_timestamp() - interval '48 hours';
  insert into video_tags_private.telegram_updates(update_id)
    values (p_update_id) on conflict do nothing;
  return found;
end;
$$;

create function public.issue_telegram_binding(p_telegram_id bigint, p_name text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  secret text := video_tags_private.upload_secret();
  expiry timestamptz := clock_timestamp() + interval '10 minutes';
  label text := left(btrim(regexp_replace(p_name, '[[:cntrl:]]', ' ', 'g')), 200);
begin
  if p_telegram_id is null or p_telegram_id not between 1 and 4503599627370495 then
    raise invalid_parameter_value using message = 'invalid_telegram_id';
  end if;
  perform pg_advisory_xact_lock(6010, hashtext(p_telegram_id::text));
  if exists (select 1 from video_tags_private.telegram_bindings where telegram_id = p_telegram_id) then
    raise sqlstate 'PT409' using message = 'already_bound';
  end if;
  delete from video_tags_private.telegram_links where expires_at <= statement_timestamp();
  insert into video_tags_private.telegram_links(telegram_id, token_digest, name, expires_at)
    values (p_telegram_id, sha256(convert_to(secret, 'UTF8')), coalesce(nullif(label, ''), p_telegram_id::text), expiry)
    on conflict (telegram_id) do update set token_digest = excluded.token_digest,
      name = excluded.name, expires_at = excluded.expires_at;
  return jsonb_build_object('token', secret, 'expiresAt', expiry);
end;
$$;

create function public.preview_telegram_binding(p_token text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  perform video_tags_private.upload_actor(auth.uid(), true);
  if p_token collate "C" ~ '^[0-9a-f]{64}$' then
    select jsonb_build_object('id', telegram_id::text, 'name', name, 'expiresAt', expires_at)
      into result from video_tags_private.telegram_links
      where token_digest = sha256(convert_to(p_token, 'UTF8')) and expires_at > statement_timestamp();
  end if;
  if result is null then raise sqlstate 'PT410' using message = 'invalid_binding'; end if;
  return result;
end;
$$;

create function public.confirm_telegram_binding(p_token text, p_expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := video_tags_private.upload_actor(p_expected_user_id, true);
  link video_tags_private.telegram_links%rowtype;
  sender bigint;
begin
  if p_token collate "C" ~ '^[0-9a-f]{64}$' then
    select telegram_id into sender from video_tags_private.telegram_links
      where token_digest = sha256(convert_to(p_token, 'UTF8'));
  end if;
  if sender is null then raise sqlstate 'PT410' using message = 'invalid_binding'; end if;
  -- Serialize link issuance and confirmation for a sender; recheck the digest
  -- after taking the lock so even a simultaneously replaced link is invalid.
  perform pg_advisory_xact_lock(6010, hashtext(sender::text));
  delete from video_tags_private.telegram_links
    where telegram_id = sender and token_digest = sha256(convert_to(p_token, 'UTF8'))
      and expires_at > clock_timestamp() returning * into link;
  if not found then raise sqlstate 'PT410' using message = 'invalid_binding'; end if;
  insert into video_tags_private.telegram_bindings(user_id, telegram_id, name)
    values (actor, sender, link.name) on conflict do nothing;
  if not found then raise sqlstate 'PT409' using message = 'already_bound'; end if;
  return true;
end;
$$;

create function public.unlink_telegram(p_expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := video_tags_private.upload_actor(p_expected_user_id, false);
begin
  delete from video_tags_private.telegram_bindings where user_id = actor;
  return true;
end;
$$;

create function public.set_telegram_visibility(p_visibility text, p_expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := video_tags_private.upload_actor(p_expected_user_id, true);
begin
  if p_visibility is null or p_visibility not in ('public', 'private') then
    raise invalid_parameter_value using message = 'invalid_visibility';
  end if;
  update video_tags_private.telegram_bindings set visibility = p_visibility where user_id = actor;
  if not found then raise sqlstate 'PT409' using message = 'not_bound'; end if;
  return true;
end;
$$;

-- Service only. The Edge Function passes a new preference only from private
-- chats. The returned nickname is the same public-safe one as read_catalog.
create function public.telegram_account(p_telegram_id bigint, p_visibility text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if p_visibility is not null then
    if p_visibility not in ('public', 'private') then
      raise invalid_parameter_value using message = 'invalid_visibility';
    end if;
    update video_tags_private.telegram_bindings set visibility = p_visibility
      where telegram_id = p_telegram_id and video_tags_private.upload_account_active(user_id);
  end if;
  select jsonb_build_object('bound', true, 'visibility', b.visibility,
           'displayName', video_tags_private.visible_nickname(p.display_name))
    into result from video_tags_private.telegram_bindings b
    join public.profiles p on p.id = b.user_id
    where b.telegram_id = p_telegram_id and video_tags_private.upload_account_active(b.user_id);
  return coalesce(result, jsonb_build_object('bound', false, 'visibility', null, 'displayName', null));
end;
$$;

-- Reserve one attempt before resolving a short link or fetching any metadata.
-- Reuse the browser's locked, rolling per-account limit, including duplicates.
create function public.begin_external_upload(p_api_key text, p_telegram_id bigint, p_visibility text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid;
  credential uuid;
  destination text;
  recent timestamptz[];
  started timestamptz;
  ticket text;
begin
  if p_telegram_id is not null then
    if p_visibility is not null or p_api_key is not null then
      raise invalid_parameter_value using message = 'invalid_visibility';
    end if;
    select user_id, version_id, visibility into actor, credential, destination
      from video_tags_private.telegram_bindings where telegram_id = p_telegram_id;
    if actor is null or not video_tags_private.upload_account_active(actor) then
      raise sqlstate 'PT403' using message = 'not_bound';
    end if;
  else
    destination := coalesce(p_visibility, 'public');
    if destination not in ('public', 'private') then
      raise invalid_parameter_value using message = 'invalid_visibility';
    end if;
    if p_api_key collate "C" ~ '^vt_[0-9a-f]{64}$' then
      update video_tags_private.upload_keys set last_used_at = clock_timestamp()
        where key_digest = sha256(convert_to(p_api_key, 'UTF8'))
        returning user_id, version_id into actor, credential;
    end if;
    if actor is null or not video_tags_private.upload_account_active(actor) then
      raise sqlstate 'PT401' using message = 'invalid_api_key';
    end if;
  end if;

  insert into video_tags_private.publish_limits(user_id) values (actor) on conflict do nothing;
  select attempts into recent from video_tags_private.publish_limits where user_id = actor for update;
  started := clock_timestamp();
  recent := array(select t from unnest(recent) t where t > started - interval '60 seconds');
  if cardinality(recent) >= 20 then
    raise sqlstate 'PT429' using message = 'rate_limited';
  end if;
  update video_tags_private.publish_limits set attempts = array_append(recent, started) where user_id = actor;

  delete from video_tags_private.upload_tickets where ticket_digest in (
    select ticket_digest from video_tags_private.upload_tickets where expires_at <= statement_timestamp()
    order by expires_at limit 64 for update skip locked
  );
  ticket := video_tags_private.upload_secret();
  insert into video_tags_private.upload_tickets(ticket_digest, user_id, source, version_id, visibility)
    values (sha256(convert_to(ticket, 'UTF8')), actor,
      case when p_telegram_id is null then 'api' else 'telegram' end, credential, destination);
  return jsonb_build_object('ticket', ticket, 'visibility', destination);
end;
$$;

-- This follows savePrivateVideo/privateSnapshot. A saved public placeholder
-- becomes a private copy in its existing slot. Never promote its public tags,
-- overwrite a private edit, or change favorites, playlists or author notes.
create function video_tags_private.add_private_upload(p_owner uuid, p_work jsonb)
returns boolean language plpgsql set search_path = ''
as $$
declare
  work_id text := p_work->>'id';
  current_snapshot jsonb;
  refs jsonb;
  needed jsonb;
  keep jsonb;
  new_snapshot jsonb;
begin
  -- Concurrent first writes by the browser and the bot meet on the PK.
  insert into public.account_libraries(user_id, snapshot, revision)
    values (p_owner, jsonb_build_object('videos', jsonb_build_array(p_work),
      'savedIds', '[]'::jsonb, 'catalogRefs', '[]'::jsonb), 1)
    on conflict (user_id) do nothing;
  if found then return true; end if;

  select snapshot into strict current_snapshot from public.account_libraries
    where user_id = p_owner for update;
  refs := coalesce(current_snapshot->'catalogRefs', '[]'::jsonb);
  if not (refs ? work_id) and exists (
    select 1 from jsonb_array_elements(current_snapshot->'videos') v where v->>'id' = work_id
  ) then return false; end if;

  needed := (current_snapshot->'savedIds') ||
    jsonb_path_query_array(current_snapshot, '$.playlists[*].videoIds[*]');
  select coalesce(jsonb_agg(v.item order by v.pos), '[]'::jsonb),
         coalesce(jsonb_agg(v.item->'id' order by v.pos) filter (where v.is_public), '[]'::jsonb)
    into keep, refs
  from (
    select item, pos, (refs ? (item->>'id') or not (item ? 'watchUrl')) as is_public
    from jsonb_array_elements(current_snapshot->'videos') with ordinality as a(item, pos)
    where item->>'id' <> work_id
  ) v where not v.is_public or needed ? (v.item->>'id');

  new_snapshot := current_snapshot || jsonb_build_object(
    'videos', jsonb_build_array(p_work) || keep, 'catalogRefs', refs
  );
  if jsonb_array_length(keep) >= 500 or octet_length(new_snapshot::text) > 2097152 then
    raise sqlstate 'PT409' using message = 'library_full';
  end if;
  update public.account_libraries set snapshot = new_snapshot, revision = revision + 1,
    updated_at = clock_timestamp() where user_id = p_owner;
  return true;
end;
$$;

create function public.finish_external_upload(p_ticket text, p_video jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  request video_tags_private.upload_tickets%rowtype;
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  platform_name text := p_video->>'platform';
  external_key text := p_video->>'externalId';
  work_title text := btrim(p_video->>'title', whitespace);
  author text := coalesce(btrim(p_video->>'channelTitle', whitespace), '');
  image text := case when platform_name = 'bilibili' then coalesce(p_video->>'thumbnailUrl', '') else '' end;
  duration integer;
  duration_label text := '';
  published timestamptz;
  work_id text := platform_name || '-' || external_key;
  new_id uuid;
  created boolean;
begin
  delete from video_tags_private.upload_tickets
    where ticket_digest = sha256(convert_to(p_ticket, 'UTF8')) and expires_at > clock_timestamp()
    returning * into request;
  if not found or not video_tags_private.upload_account_active(request.user_id) then
    raise sqlstate 'PT403' using message = 'invalid_ticket';
  end if;
  -- The user may have revoked, unlinked, or switched to private while the
  -- provider was responding. Lock the matching credential through commit.
  if request.source = 'api' then
    perform 1 from video_tags_private.upload_keys where user_id = request.user_id
      and version_id = request.version_id for share;
  else
    perform 1 from video_tags_private.telegram_bindings where user_id = request.user_id
      and version_id = request.version_id and visibility = request.visibility for share;
  end if;
  if not found then raise sqlstate 'PT403' using message = 'invalid_ticket'; end if;

  if jsonb_typeof(p_video) is distinct from 'object' or octet_length(p_video::text) > 8192
    or jsonb_typeof(p_video->'platform') is distinct from 'string'
    or jsonb_typeof(p_video->'externalId') is distinct from 'string'
    or jsonb_typeof(p_video->'title') is distinct from 'string'
    or jsonb_typeof(p_video->'channelTitle') not in ('string', 'null')
    or jsonb_typeof(p_video->'thumbnailUrl') not in ('string', 'null')
    or jsonb_typeof(p_video->'durationSec') not in ('number', 'null')
    or jsonb_typeof(p_video->'publishedAt') not in ('string', 'null')
    or not ((platform_name = 'youtube' and external_key collate "C" ~ '^[A-Za-z0-9_-]{11}$')
         or (platform_name = 'bilibili' and external_key collate "C" ~ '^BV[A-Za-z0-9]{10}$'))
    or video_tags_private.utf16_length(work_title) not between 1 and 120
    or video_tags_private.utf16_length(author) > 120
    or work_title ~ '[[:cntrl:]]' or author ~ '[[:cntrl:]]'
    or length(image) > 200 or (image <> '' and image collate "C" !~
      '^https://i[0-9]\.hdslb\.com/bfs/([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.(jpe?g|png|webp|avif)$')
    or (p_video->>'durationSec') collate "C" !~ '^[0-9]{1,9}$'
  then raise invalid_parameter_value using message = 'invalid_video'; end if;
  duration := (p_video->>'durationSec')::integer;
  begin
    published := (p_video->>'publishedAt')::timestamptz;
  exception when data_exception then
    raise invalid_parameter_value using message = 'invalid_video';
  end;
  if not isfinite(published) then raise invalid_parameter_value using message = 'invalid_video'; end if;

  if request.visibility = 'private' then
    if duration is not null then
      duration_label := case when duration >= 3600 then
        (duration / 3600)::text || ':' || lpad((duration / 60 % 60)::text, 2, '0')
        else (duration / 60)::text end || ':' || lpad((duration % 60)::text, 2, '0');
    end if;
    created := video_tags_private.add_private_upload(request.user_id, jsonb_build_object(
      'id', work_id, 'platform', platform_name, 'externalId', external_key,
      'title', work_title, 'creator', author, 'tags', '[]'::jsonb, 'image', image,
      'duration', duration_label, 'watchUrl', case when platform_name = 'youtube'
        then 'https://www.youtube.com/watch?v=' else 'https://www.bilibili.com/video/' end || external_key
    ));
  else
    -- Same first-publisher and tombstone semantics as publish_work. No copy
    -- from account_libraries is ever used to populate a public work.
    insert into public.videos(platform, external_id, title, creator, thumbnail_url, duration_sec, published_at)
      values (platform_name, external_key, work_title, author, nullif(image, ''), duration, published)
      on conflict (platform, external_id) do nothing returning id into new_id;
    created := new_id is not null;
    if created then
      insert into video_tags_private.publishers(video_id, user_id) values (new_id, request.user_id);
    else
      perform 1 from public.videos where platform = platform_name and external_id = external_key
        and removed_at is null for share;
      if not found then raise sqlstate 'PT410' using message = 'removed'; end if;
    end if;
  end if;
  return jsonb_build_object('workId', work_id, 'visibility', request.visibility, 'created', created);
end;
$$;

revoke all on function video_tags_private.upload_secret(),
  video_tags_private.upload_account_active(uuid), video_tags_private.upload_actor(uuid, boolean),
  video_tags_private.add_private_upload(uuid, jsonb)
  from public, anon, authenticated, service_role;

revoke all on function public.external_upload_settings(), public.rotate_upload_key(uuid),
  public.revoke_upload_key(uuid), public.preview_telegram_binding(text),
  public.confirm_telegram_binding(text, uuid), public.unlink_telegram(uuid),
  public.set_telegram_visibility(text, uuid), public.claim_telegram_update(bigint),
  public.issue_telegram_binding(bigint, text), public.telegram_account(bigint, text),
  public.begin_external_upload(text, bigint, text), public.finish_external_upload(text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.external_upload_settings(), public.rotate_upload_key(uuid),
  public.revoke_upload_key(uuid), public.preview_telegram_binding(text),
  public.confirm_telegram_binding(text, uuid), public.unlink_telegram(uuid),
  public.set_telegram_visibility(text, uuid) to authenticated;
grant execute on function public.claim_telegram_update(bigint), public.issue_telegram_binding(bigint, text),
  public.telegram_account(bigint, text), public.begin_external_upload(text, bigint, text),
  public.finish_external_upload(text, jsonb) to service_role;
