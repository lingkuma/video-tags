# Architecture decisions

These decisions resolve open implementation details in `Task.md`. The task file is intentionally left unchanged because it is locally ignored.

## Product and UI

- Build a mobile-first video library, not a social network. The primary experience is browsing and organizing saved videos; channel following is a secondary workflow.
- Use an image-led responsive video grid inspired by visual discovery products (Pinterest-style layout), with original components, copy, spacing, and colors. Do not reproduce a reference site's assets or distinctive page design.
- On narrow screens, use a predictable two-column thumbnail grid where space permits and collapse to one column on very small devices. Keep navigation, filters, and add-link actions reachable without horizontal scrolling.
- Use a warm neutral canvas, high-contrast text, and restrained coral/orange accent; platform identity is communicated with labels rather than platform-colored full cards. Support reduced motion and keyboard operation.

## Platform URL resolution

- Keep URL recognition pure and synchronous (`parseUrl`) for IDs already present in a URL.
- Add asynchronous `resolveUrl` for network-dependent aliases: YouTube handles and Bilibili short links. Do not perform network I/O from `parseUrl`.
- Validate URL schemes and hostnames before fetching. Bilibili short-link resolution must follow a small bounded number of redirects, allow only known Bilibili hosts, and enforce timeouts.
- Metadata failures must not prevent saving a valid platform ID. Persist a minimal record and offer an explicit retry path; cache successful metadata for 24 hours.

## New-video and unread semantics

- `follows.created_at` is the follow baseline. Existing channel videos are not presented as new merely because they were first imported after the follow.
- A video counts as new for a follow when its valid `published_at` is later than `follows.created_at`; unknown publish times are not automatically treated as new.
- The update feed is unread when `published_at > last_seen_at`, with `last_seen_at` initialized to the follow time. Opening the update page advances the followed channels' `last_seen_at` to the current time.
- Polling is idempotent and must not backdate `last_checked_at` on failures. A successful empty poll still advances it.

## Data integrity and privacy

- Keep globally deduplicated channels and videos. Enforce ownership and compatibility for collections and polymorphic target references with database triggers plus server-side validation; deleting a target must clean dependent taggings and collection items.
- Public taggings are public as aggregate attribution only. Client-facing queries expose tag counts, not individual taggers' profile IDs. A user may remove only their own tagging.
- Private tags and private taggings are scoped to the authenticated owner in both RLS and application queries. RLS tests cover anonymous, ordinary-user, owner, and admin cases.
- Every browser-facing mutation goes through authenticated Supabase requests with RLS. The service-role key is restricted to server-only modules and is never imported by client components.

## Deployment and operations

- Deploy the application to Fugue; use the platform-provided domain. Do not add a Vercel deployment workflow unless requested later.
- Deploy the client as a Next.js static export (`out/`) with Fugue's `static-site` strategy. The Fugue buildpack builder currently fails to start a container on its cgroup v2 host; the static-site path completed and serves the app.
- Let Fugue's automatic right-sizing policy manage CPU and memory. Do not set explicit resource requests or limits unless Fugue allows tenant-level overrides; its current app resource policy is platform-managed.
- Guests use the original localStorage library. Supabase Auth resolves email links on the client. Each account has a private, versioned account_libraries snapshot protected by RLS. A checked RPC binds the caller and expected revision to each save. Importing a guest library requires an explicit choice before the first cloud write. The shared catalogue uses read_catalog and authenticated publish_work. remove_work is admin-only and preserves a tombstone. User snapshots keep private legacy links, references for saved items and playlists, and author notes. The public listing never derives from these snapshots. Public uploader names are random nicknames, distinct from source creators.
- When server-side features such as Supabase Auth callbacks, protected API routes, cron handlers, or server-only provider keys are added, switch the service to a Node.js runtime build and re-check resource sizing.
- Use GitHub Actions for hourly polling unless Fugue's scheduled job feature is explicitly configured. The poll endpoint remains protected by `CRON_SECRET` and is safe to invoke more than once.
- Supabase remains the managed database/auth provider. No database or service credentials are stored in the repository; `.env.local` is ignored and `.env.example` contains names only.

