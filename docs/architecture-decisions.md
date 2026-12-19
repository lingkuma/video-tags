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
- A poll checks publication time against the previous successful scan and each follow's start. If a provider omits the date, only previously unseen items ahead of a known video qualify. Initial scans and historical imports do not create notifications.
- Opening a video writes a private read receipt for that account. Opening the feed leaves unread counts intact. Marking all read records receipts for the current updates and advances `last_seen_at`. Unfollowing removes that account's receipts for the channel.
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
- Keep the static export on Fugue. Supabase Edge Functions handle authenticated uploads, Telegram webhooks, provider lookups and background work.
- Supabase Cron dispatches one due page per minute via pg_net. Use a database-issued, single-use ticket and a short-lived job lease. A channel with followers shares one hourly poll. Successful pages commit their cursor and videos in one transaction. Polling, subscription-only baselines and historical imports share the queue. The static client only submits jobs and reads account-scoped progress.
- Supabase remains the managed database/auth provider. No database or service credentials are stored in the repository; `.env.local` is ignored and `.env.example` contains names only.

## External uploads and moderation

- Use the Telegram sender's numeric ID. A private chat issues a ten-minute single-use link. The site clears the fragment, displays both identities and requires confirmation by a signed-in, verified account. A replaced or consumed link cannot be used again.
- Verify the webhook header before reading the event. Ignore unapproved chats before link parsing, database work or network access. Keep only an update ID and timestamp for replay suppression. Telegram receives a Bot API method in the HTTP response, so the server needs no bot credential or polling loop.
- The upload API accepts a single URL and an optional visibility. A per-account key identifies the uploader and cannot manage a library or invoke administrative actions. External uploads share the budget for public browser submissions. A one-use ticket pins the identity and destination. Commit checks for key rotation, revoked bindings and changed Telegram preferences.
- Public writes preserve the original publisher and metadata. Private writes lock the account snapshot, preserve existing edits, favorites and playlists, and advance its revision. The authenticated client refreshes an unchanged snapshot on focus.
- Channel and playlist imports require separate account grants. Administrators have both by default and review applications against their original timestamps. Scheduling, leasing and page commits check current authorization. Existing follows and published work survive permission changes. A channel association may have been added later, so the management interface also offers independent uploader and creator filters.
- YouTube playlist jobs use the same queue and admission limits. Each public video retains its own channel. Only the requesting account can retrieve the ordered references to save a personal list, and the existing snapshot limits still apply. Playlist jobs never sponsor polling.
- Bulk removal accepts a fixed set of up to 10,000 work IDs and checks the administrator and expected account in one transaction. Invalid selections abort the batch. Normal catalog tombstones apply, and private library records remain untouched.

