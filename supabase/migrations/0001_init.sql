-- Shared catalogue and per-account organization. UUID generation is built into
-- the PostgreSQL versions used by Supabase.
create schema video_tags_private;
revoke all on schema video_tags_private from public, anon, authenticated, service_role;
grant usage on schema video_tags_private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.channels (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('youtube', 'bilibili')),
  external_id text not null,
  title text,
  avatar_url text,
  description text,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (platform, external_id)
);

create table public.videos (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('youtube', 'bilibili')),
  external_id text not null,
  channel_id uuid references public.channels (id) on delete set null,
  title text,
  thumbnail_url text,
  duration_sec integer check (duration_sec >= 0),
  published_at timestamptz,
  embeddable boolean,
  created_at timestamptz not null default now(),
  unique (platform, external_id)
);
create index videos_channel_published_at on public.videos (channel_id, published_at);

create table public.tag_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  scope text not null check (scope in ('public', 'private')),
  owner_id uuid references auth.users (id) on delete cascade,
  category_id uuid references public.tag_categories (id) on delete set null,
  alias_of uuid references public.tags (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((scope = 'public' and owner_id is null) or (scope = 'private' and owner_id is not null))
);
create unique index tags_public_name on public.tags (lower(name)) where scope = 'public';
create unique index tags_private_name on public.tags (owner_id, lower(name)) where scope = 'private';
create index tags_category_id on public.tags (category_id);
create index tags_alias_of on public.tags (alias_of);

create table public.taggings (
  id uuid primary key default gen_random_uuid(),
  tag_id uuid not null references public.tags (id) on delete cascade,
  target_type text not null check (target_type in ('channel', 'video')),
  target_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- Keep polymorphic IDs compatible with actual foreign keys and delete cleanup.
  channel_target_id uuid generated always as (case when target_type = 'channel' then target_id end) stored
    references public.channels (id) on delete cascade,
  video_target_id uuid generated always as (case when target_type = 'video' then target_id end) stored
    references public.videos (id) on delete cascade,
  unique (tag_id, target_type, target_id, user_id)
);
create index taggings_target on public.taggings (target_type, target_id);
create index taggings_user_id on public.taggings (user_id);
create index taggings_channel_target on public.taggings (channel_target_id);
create index taggings_video_target on public.taggings (video_target_id);

create table public.follows (
  user_id uuid not null references auth.users (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (user_id, channel_id)
);
create index follows_channel_id on public.follows (channel_id);

create table public.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('folder', 'playlist')),
  item_type text not null check (item_type in ('channel', 'video')),
  name text not null check (btrim(name) <> ''),
  parent_id uuid,
  parent_kind text generated always as ('folder'::text) stored,
  created_at timestamptz not null default now(),
  check (kind <> 'playlist' or item_type = 'video'),
  unique (id, item_type),
  unique (id, user_id, item_type, kind),
  foreign key (parent_id, user_id, item_type, parent_kind)
    references public.collections (id, user_id, item_type, kind) on delete cascade
);
create index collections_user_id on public.collections (user_id);
create index collections_parent_id on public.collections (parent_id);

create table public.collection_items (
  collection_id uuid not null,
  target_id uuid not null,
  item_type text not null,
  position integer not null default 0,
  added_at timestamptz not null default now(),
  channel_target_id uuid generated always as (case when item_type = 'channel' then target_id end) stored
    references public.channels (id) on delete cascade,
  video_target_id uuid generated always as (case when item_type = 'video' then target_id end) stored
    references public.videos (id) on delete cascade,
  primary key (collection_id, target_id),
  foreign key (collection_id, item_type) references public.collections (id, item_type) on delete cascade
);
create index collection_items_channel_target on public.collection_items (channel_target_id);
create index collection_items_video_target on public.collection_items (video_target_id);

create function video_tags_private.create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

create trigger video_tags_create_profile
after insert on auth.users
for each row execute function video_tags_private.create_profile();

-- Backfill Auth users who existed before this migration.
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

create function video_tags_private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles where id = (select auth.uid()) and is_admin
  );
$$;

-- FOR SHARE normally also applies the tag's UPDATE policy, which would
-- prevent non-admins from using a public tag as a private tag's alias.
create function video_tags_private.check_tag_alias()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  alias_id uuid := new.alias_of;
  alias_scope text;
  alias_owner uuid;
begin
  if tg_op = 'UPDATE' then
    if old.scope is distinct from new.scope or old.owner_id is distinct from new.owner_id then
      raise check_violation using message = 'Tag scope and owner cannot be changed';
    end if;
  end if;

  while alias_id is not null loop
    if alias_id = new.id then
      raise check_violation using message = 'Tag aliases cannot form a cycle';
    end if;
    select scope, owner_id, alias_of into alias_scope, alias_owner, alias_id
      from public.tags where id = alias_id for share;
    if not found
      or (alias_scope = 'private' and alias_owner is distinct from new.owner_id) then
      raise check_violation using message = 'Invalid tag alias';
    end if;
  end loop;
  return new;
end;
$$;

create trigger check_tag_alias
before insert or update of alias_of, scope, owner_id on public.tags
for each row execute function video_tags_private.check_tag_alias();

create function video_tags_private.check_collection_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  ancestor_id uuid := new.parent_id;
begin
  while ancestor_id is not null loop
    if ancestor_id = new.id then
      raise check_violation using message = 'Collection nesting cannot form a cycle';
    end if;
    select parent_id into ancestor_id
      from public.collections where id = ancestor_id for share;
    if not found then
      exit;
    end if;
  end loop;
  return new;
end;
$$;

create trigger check_collection_parent
before insert or update of parent_id on public.collections
for each row execute function video_tags_private.check_collection_parent();

create function video_tags_private.set_collection_item_type()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  select item_type into new.item_type from public.collections where id = new.collection_id;
  if not found then
    raise foreign_key_violation using message = 'Collection is unavailable';
  end if;
  return new;
end;
$$;

create trigger set_collection_item_type
before insert or update of collection_id on public.collection_items
for each row execute function video_tags_private.set_collection_item_type();

revoke execute on all functions in schema video_tags_private from public, anon, authenticated, service_role;
grant execute on function video_tags_private.is_admin() to authenticated;

alter table public.profiles enable row level security;
alter table public.channels enable row level security;
alter table public.videos enable row level security;
alter table public.tag_categories enable row level security;
alter table public.tags enable row level security;
alter table public.taggings enable row level security;
alter table public.follows enable row level security;
alter table public.collections enable row level security;
alter table public.collection_items enable row level security;

create policy profiles_read on public.profiles for select to anon, authenticated using (true);
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy channels_read on public.channels for select to anon, authenticated using (true);
create policy videos_read on public.videos for select to anon, authenticated using (true);
create policy tag_categories_read on public.tag_categories for select to anon, authenticated using (true);

create policy tags_read on public.tags for select to anon, authenticated
  using (scope = 'public' or owner_id = (select auth.uid()));
create policy tags_insert on public.tags for insert to authenticated
  with check (scope = 'public' or owner_id = (select auth.uid()));
create policy tags_update on public.tags for update to authenticated
  using (owner_id = (select auth.uid()) or (scope = 'public' and (select video_tags_private.is_admin())))
  with check (owner_id = (select auth.uid()) or (scope = 'public' and (select video_tags_private.is_admin())));
create policy tags_delete on public.tags for delete to authenticated
  using (owner_id = (select auth.uid()) or (scope = 'public' and (select video_tags_private.is_admin())));

-- Other users' attribution is visible only through grouped public counts.
create policy taggings_read_own on public.taggings for select to authenticated
  using (user_id = (select auth.uid()) and exists (
    select 1 from public.tags t where t.id = tag_id
  ));
create policy taggings_insert_own on public.taggings for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.tags t
    where t.id = tag_id and (t.scope = 'public' or t.owner_id = (select auth.uid()))
  ));
create policy taggings_delete_own on public.taggings for delete to authenticated
  using (user_id = (select auth.uid()) and exists (
    select 1 from public.tags t where t.id = tag_id
  ));

create policy follows_own on public.follows for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy collections_own on public.collections for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy collection_items_own on public.collection_items for all to authenticated
  using (exists (
    select 1 from public.collections c where c.id = collection_id and c.user_id = (select auth.uid())
  )) with check (exists (
    select 1 from public.collections c where c.id = collection_id and c.user_id = (select auth.uid())
  ));

-- This aggregate intentionally uses the view owner's read access so public tags
-- count all assignments without publishing user IDs or any private assignments.
create view public.public_tag_counts with (security_barrier = true, security_invoker = false) as
select g.tag_id, g.target_type, g.target_id, count(*) as tagging_count
from public.taggings g
join public.tags t on t.id = g.tag_id and t.scope = 'public'
group by g.tag_id, g.target_type, g.target_id;

-- Supabase projects can have different default grants for public schema tables.
revoke all on public.profiles, public.channels, public.videos, public.tag_categories, public.tags,
  public.taggings, public.follows, public.collections, public.collection_items, public.public_tag_counts
  from public, anon, authenticated, service_role;
grant select (id, display_name) on public.profiles to anon, authenticated;
grant update (display_name) on public.profiles to authenticated;

grant select on public.channels, public.videos, public.tag_categories, public.tags, public.public_tag_counts
  to anon, authenticated;
grant insert (name, scope, owner_id), update (name, category_id, alias_of), delete on public.tags
  to authenticated;
grant select, insert (tag_id, target_type, target_id, user_id), delete on public.taggings to authenticated;

grant select, insert (user_id, channel_id), update (last_seen_at), delete on public.follows to authenticated;
grant select, insert (user_id, kind, item_type, name, parent_id), update (name, parent_id), delete
  on public.collections to authenticated;
grant select, insert (collection_id, target_id, position), update (position), delete
  on public.collection_items to authenticated;

grant select, insert, update, delete on public.profiles, public.channels, public.videos, public.tag_categories,
  public.tags, public.taggings, public.follows, public.collections, public.collection_items to service_role;
grant select on public.public_tag_counts to service_role;
