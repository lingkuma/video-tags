"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Bell,
  CloudDownload,
  ListPlus,
  ListMusic,
  UserRound,
  Pencil,
  Trash2,
  LockKeyhole,
  Ellipsis,
  Bookmark,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  LayoutGrid,
  LibraryBig,
  Link2,
  ListFilter,
  Cloud,
  Play,
  Plus,
  Search,
  ShieldCheck,
  StickyNote,
  Tags,
  X,
} from "lucide-react";
import {
  authorKey,
  type Library,
  filterDemoVideos,
  removeVideo,
  type DemoVideo,
  type Platform,
} from "@/lib/demo-library";
import { messages as m } from "@/messages/zh-CN";
import { importMessages } from "@/messages/imports";
import { type ImportKind } from "@/lib/import-access";
import { ImportAccess } from "./import-access";

import { Account } from "./account";
import { useTelegramBinding } from "./telegram-route";
import { useAccountLibrary } from "./use-account-library";
import { Editor } from "./editor";
import { DensitySwitch } from "./density";
import { AddMode, QueueStatus, useImports } from "./channel-import";
import { FollowedChannels } from "./followed-channels";
import { useChannelFeed } from "./use-channel-feed";
import { summarizeFeed } from "@/lib/channel-feed";
import { feedMessages } from "@/messages/channel-feed";
import hub from "./library-hub.module.css";
import { LibrarySwitch } from "./library-switch";
import { WorkTags } from "./work-tags";
import { PlaylistPanel } from "./playlists";

import {
  canManageCatalog,
  useCatalogRoute,
  catalogLink,
} from "./catalog-route";
import { AuthorIntro, WorkPlayer, coverFor } from "./details";

import { useCatalog } from "./use-catalog";
import { WorkFeedback } from "./work-feedback";
import { UploaderFilter } from "./uploader-filter";
import {
  libraryView,
  privateSnapshot,
  savePrivateVideo,
  byUploader,
  tagIndex,
} from "@/lib/library-view";
import { getSupabase } from "@/lib/supabase/browser";
import { publishWork, removeWork, setWorkTag } from "@/lib/supabase/catalog";

const CatalogManagement = dynamic(
  () =>
    import("./catalog-management").then((module) => module.CatalogManagement),
  {
    loading: () => (
      <p role="status" className="sync">
        {m.catalogLoading}
      </p>
    ),
  },
);

const tabs = [
  ["library", LayoutGrid],
  ["updates", Bell],
  ["personal", LockKeyhole],
  ["saved", Bookmark],
  ["added", Link2],
] as const;
type Tab = (typeof tabs)[number][0];
type Panel =
  | "help"
  | "index"
  | "edit"
  | "add"
  | "imports"
  | "playlists"
  | "authors"
  | "share"
  | "workTags";

function Brand() {
  return (
    <div className="brand">
      <span>
        <Play size={17} fill="currentColor" />
      </span>
      {m.brand}
    </div>
  );
}

function PublicTagButton({
  video,
  detail = false,
  onOpen,
}: {
  video: DemoVideo;
  detail?: boolean;
  onOpen: () => void;
}) {
  if (!video.watchUrl) return null;
  const more = video.tags.length - 3;
  return (
    <button
      className="tag-add public-tag-button"
      aria-label={m.manageTags(video.title)}
      onClick={onOpen}
    >
      <Plus />
      {detail || !video.tags.length ? m.addTag : more > 0 ? more : null}
    </button>
  );
}

export default function Home() {
  const binding = useTelegramBinding();
  const store = useAccountLibrary();
  return (
    <LibraryView
      key={store.user?.id ?? "guest"}
      store={store}
      binding={binding}
    />
  );
}

function LibraryView({
  store,
  binding,
}: {
  store: ReturnType<typeof useAccountLibrary>;
  binding: ReturnType<typeof useTelegramBinding>;
}) {
  const { storageStatus, cloudStatus, user } = store;
  const catalog = useCatalog(store.ready, store.configured, user?.id);
  const admin = canManageCatalog(store, catalog);
  const feed = useChannelFeed(
    store.ready && store.configured,
    user?.id,
    catalog.refresh,
  );
  const { unread, followed } = summarizeFeed(feed, "");
  const following = new Set(followed.map((c) => c.id));
  const unreadIds = new Set(
    feed.updates.filter((u) => u.unread).map((u) => u.work_id),
  );
  const [selectedChannel, setSelectedChannel] = useState<string | null>(null);
  const filterChannel =
    selectedChannel && following.has(selectedChannel) ? selectedChannel : null;
  const refreshCatalog = catalog.refresh;
  const refreshFeed = feed.refresh;
  const refreshImports = useCallback(() => {
    void refreshCatalog();
    void refreshFeed();
  }, [refreshCatalog, refreshFeed]);
  const queue = useImports(!!user && !store.recovery, refreshImports);
  const [importKind, setImportKind] = useState<ImportKind>("channel");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [publishError, setPublishError] = useState("");
  const [uploaders, setUploaders] = useState<string[]>([]);
  const editable = store.editable && catalog.loaded && !submitting;
  const {
    view: data,
    publicVideos,
    records,
    privateVideos,
    personalVideos,
  } = libraryView(store.data, catalog.items);
  const names = [
    ...new Set(
      catalog.items.flatMap((item) => (item.uploader ? [item.uploader] : [])),
    ),
  ];
  function update(next: Library) {
    if (!editable) return;
    const snapshot = privateSnapshot(store.data, next);
    if (
      snapshot.videos.length > 500 ||
      snapshot.savedIds.length > 500 ||
      snapshot.playlists?.some((p) => p.videoIds.length > 500)
    ) {
      window.alert(m.personalLimit);
      return;
    }
    store.update(snapshot);
  }
  const { section, id } = useCatalogRoute(admin);
  const managing = section === "manage";
  const managementClient = managing && admin ? getSupabase() : null;
  const tab: Tab =
    section === "saved" ||
    section === "added" ||
    section === "personal" ||
    section === "updates"
      ? section
      : "library";
  const { playlists = [], authorNotes = [] } = data;
  const playlist =
    section === "playlist" ? playlists.find((p) => p.id === id) : undefined;
  const byId = new Map(personalVideos.map((v) => [v.id, v]));
  const privateById = new Map(privateVideos.map((v) => [v.id, v]));
  const isPrivate = (video: DemoVideo) => privateById.get(video.id) === video;
  const work =
    section === "private"
      ? privateById.get(id)
      : section === "work"
        ? records.get(id)?.video
        : undefined;
  const record =
    work && section !== "private" ? records.get(work.id) : undefined;
  const unreadWork = record && unreadIds.has(id) ? id : null;
  const markRead = feed.markRead;
  useEffect(() => {
    if (unreadWork) void markRead(unreadWork);
  }, [unreadWork, markRead]);
  const authors = new Map<string, string>();
  for (const { creator } of [...authorNotes, ...publicVideos, ...privateVideos])
    if (creator.trim()) authors.set(authorKey(creator), creator);
  const author = section === "author" ? authors.get(authorKey(id)) : undefined;
  const special = ["author", "playlist", "work", "private"].includes(section);
  const missing = special && !work && !author && !playlist;
  const heading = author ?? playlist?.name ?? work?.title ?? m[tab];
  const dragged = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [filters, setFilters] = useState<string[]>([]);
  const [panel, setPanel] = useState<Panel>("help");
  const [choice, setChoice] = useState<"private" | "public">("private");
  const visibility =
    panel === "add" ? choice : panel === "edit" ? "private" : "public";
  const [editing, setEditing] = useState<DemoVideo>();

  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        const input =
          search.current ??
          document.querySelector<HTMLInputElement>('main input[type="search"]');
        input?.focus();
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, []);

  const { savedIds } = data;
  const lists = {
    library: publicVideos,
    updates: feed.updates.flatMap((row) => {
      if (filterChannel && row.channel_id !== filterChannel) return [];
      return records.get(row.work_id)?.video ?? [];
    }),
    saved: personalVideos.filter((video) => savedIds.includes(video.id)),
    added: publicVideos.filter((v) => records.get(v.id)?.mine),
    personal: privateVideos,
  };
  const entries = playlist
    ? playlist.videoIds.flatMap((key) => byId.get(key) ?? [])
    : author
      ? [
          ...new Map(
            [...publicVideos, ...privateVideos]
              .filter((v) => authorKey(v.creator) === authorKey(author))
              .map((v) => [v.id, v]),
          ).values(),
        ]
      : lists[tab];
  const privateDetail = !!work && !record;
  const { counts, allTags } = tagIndex(privateDetail ? privateVideos : entries);
  const results = filterDemoVideos(
    byUploader(
      uploaders.length ? entries.filter((v) => !isPrivate(v)) : entries,
      records,
      uploaders,
    ),
    query,
    filters,
    platform,
  );
  const resultKey = JSON.stringify([
    section,
    id,
    query,
    platform,
    filters,
    uploaders,
    filterChannel,
  ]);
  const [range, setRange] = useState({ key: "", size: 48 });
  const visibleCount = range.key === resultKey ? range.size : 48;
  const visibleResults = results.slice(0, visibleCount);
  function move(from: string, to: string) {
    if (!playlist || !editable || from === to) return;
    const videoIds = [...playlist.videoIds];
    const start = videoIds.indexOf(from),
      end = videoIds.indexOf(to);
    if (start < 0 || end < 0) return;
    videoIds.splice(start, 1);
    videoIds.splice(end, 0, from);
    update({
      ...data,
      playlists: playlists.map((p) =>
        p === playlist ? { ...p, videoIds } : p,
      ),
    });
  }
  const isFiltered = Boolean(
    query || filters.length || uploaders.length || platform !== "all",
  );
  const chips = [...new Set([...filters, ...allTags.slice(0, 7)])];

  function clearFilters() {
    setUploaders([]);
    setQuery("");
    setPlatform("all");
    setFilters([]);
  }

  function navigate(nextTab: Parameters<typeof catalogLink>[0], key?: string) {
    setNotice("");
    clearFilters();
    window.location.assign(catalogLink(nextTab, key));
    close();
    window.scrollTo(0, 0);
  }

  function toggleTag(tag: string) {
    setFilters((current) =>
      current.includes(tag)
        ? current.filter((item) => item !== tag)
        : [...current, tag],
    );
  }

  function signIn() {
    dialog.current?.close();
    document
      .querySelector<HTMLButtonElement>("header button[aria-haspopup=dialog]")
      ?.click();
  }

  function openImport(kind: ImportKind) {
    setImportKind(kind);
    show("imports");
  }

  function show(kind: Panel, video?: DemoVideo) {
    if (kind === "imports") {
      void queue.reload();
    }
    if ((kind === "add" || kind === "edit") && !editable) return;
    if (kind === "add") setChoice("private");
    if (kind === "share" && !user) return signIn();
    setNotice("");
    setPublishError("");
    setPanel(kind);
    setEditing(video);

    dialog.current?.showModal();
  }

  function close() {
    dialog.current?.close();
  }

  async function save(video: DemoVideo) {
    if (!editable) return;
    if (visibility === "private") {
      if (panel === "edit" && editing?.id !== video.id) return;
      const next = savePrivateVideo(
        store.data,
        video,
        panel === "edit" ? "edit" : "add",
      );
      if (!next) {
        setPublishError(
          privateById.has(video.id) ? m.invalidSubmission : m.personalLimit,
        );
        return;
      }
      store.update(next);
      if (panel === "edit") close();
      else navigate("private", video.id);
      return;
    }
    if (!user) return;
    const client = getSupabase();
    if (!client) return;
    setSubmitting(true);
    setPublishError("");
    try {
      const created = await publishWork(client, video);
      const latest = await catalog.refresh();
      navigate(latest ? "work" : "library", latest ? video.id : undefined);
      setNotice(
        !latest ? m.offlineSuccess : created ? m.published : m.duplicateWork,
      );
    } catch (error) {
      const code = (error as { code?: string })?.code;
      const message =
        code === "PT410"
          ? m.removed
          : code === "PT429"
            ? m.tooFast
            : code === "42501"
              ? m.denied
              : code === "22023"
                ? m.invalidSubmission
                : m.publishFailed;
      setPublishError(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function changeTag(name: string, enabled: boolean) {
    if (!user || !editing || submitting) return false;
    const client = getSupabase();
    if (!client) return false;
    setSubmitting(true);
    setPublishError("");
    try {
      await setWorkTag(client, editing.id, name, enabled);
      const latest = await catalog.refresh();
      if (!latest) setPublishError(m.offlineSuccess);
      return !!latest;
    } catch (error) {
      const code = (error as { code?: string }).code;
      setPublishError(
        code === "22023"
          ? m.tagError
          : code === "PT410"
            ? m.removed
            : m.tagFailed,
      );
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function unpublish() {
    if (
      !admin ||
      !work ||
      !record ||
      !editable ||
      !window.confirm(m.unpublishConfirm)
    )
      return;
    const client = getSupabase();
    if (!client) return;
    setSubmitting(true);
    try {
      await removeWork(client, work.id);
      const latest = await catalog.reconcileRemoved([work.id]);
      void refreshFeed();
      navigate("library");
      setNotice(latest ? m.unpublishDone : m.offlineSuccess);
    } catch {
      setNotice(m.publishFailed);
    } finally {
      setSubmitting(false);
    }
  }

  function removePrivate(video: DemoVideo) {
    if (
      !editable ||
      !privateById.has(video.id) ||
      !window.confirm(m.removePrivateConfirm(video.title))
    )
      return;
    // Use the raw account snapshot: the view-level update helper intentionally
    // preserves private links, which would otherwise put this video back.
    store.update(removeVideo(store.data, video.id));
    navigate("personal");
    setNotice(m.privateRemoved);
  }

  function toggleSaved(id: string) {
    update({
      ...data,
      savedIds: savedIds.includes(id)
        ? savedIds.filter((item) => item !== id)
        : [...savedIds, id],
    });
  }

  function selectFromIndex(tag: string) {
    if (work || missing || managing) {
      navigate(privateDetail ? "personal" : "library");
      setFilters([tag]);
      return;
    }
    toggleTag(tag);
    close();
    window.scrollTo(0, 0);
  }

  function creatorLink(video: DemoVideo) {
    if (!video.creator && !isPrivate(video))
      return <span className="creator author-link">{m.noName}</span>;
    return (
      <button
        className="creator author-link"
        disabled={!video.creator && !editable}
        onClick={() =>
          video.creator
            ? navigate("author", authorKey(video.creator))
            : show("edit", video)
        }
      >
        <UserRound size={14} />
        <span>{video.creator || m.noCreator}</span>
        {!video.watchUrl && <small>{m.demo}</small>}
      </button>
    );
  }
  function bookmark(video: DemoVideo) {
    const saved = savedIds.includes(video.id);
    return (
      <button
        className="bookmark"
        disabled={!editable}
        aria-label={(saved ? m.unbookmark : m.bookmark)(video.title)}
        aria-pressed={saved}
        onClick={() => toggleSaved(video.id)}
      >
        <Bookmark fill={saved ? "currentColor" : "none"} />
      </button>
    );
  }

  return (
    <>
      <aside>
        <Brand />
        <nav aria-label={m.nav}>
          {tabs.map(([name, Icon]) => (
            <button
              key={name}
              aria-current={
                !special && !managing && tab === name ? "page" : undefined
              }
              onClick={() => navigate(name)}
            >
              <Icon />
              {m[name]}
              {name === "updates" ? (
                unread > 0 && <b className={hub.notice}>{unread}</b>
              ) : (
                <small>{lists[name].length}</small>
              )}
            </button>
          ))}
          <button
            aria-current={playlist ? "page" : undefined}
            onClick={() => show("playlists")}
          >
            <ListMusic />
            {m.playlists}
            <small>{playlists.length}</small>
          </button>
          <button onClick={() => openImport("channel")}>
            <CloudDownload />
            {importMessages.channel}
          </button>
          <button onClick={() => openImport("playlist")}>
            <ListPlus />
            {importMessages.playlist}
          </button>
          {admin && (
            <button
              aria-current={managing ? "page" : undefined}
              onClick={() => navigate("manage")}
            >
              <ShieldCheck />
              {m.manage}
            </button>
          )}
          <button
            aria-current={author ? "page" : undefined}
            onClick={() => show("authors")}
          >
            <UserRound />
            {m.authors}
            <small>{authors.size}</small>
          </button>
        </nav>
        <section className="side-tags">
          <h2>{m.popular}</h2>
          {allTags.slice(0, 6).map((tag) => (
            <button
              key={tag}
              aria-pressed={filters.includes(tag)}
              onClick={() => selectFromIndex(tag)}
            >
              <i />
              <span>{tag}</span>
              <small>{counts.get(tag)}</small>
            </button>
          ))}
          <button onClick={() => show("index")}>
            <Tags />
            {m.index}
            <ChevronRight />
          </button>
        </section>
        <button className="help" onClick={() => show("help")}>
          <HelpCircle />
          {m.help}
        </button>
      </aside>

      <main>
        <header>
          <Brand />
          {managing ? (
            <div className={hub.spacer} />
          ) : (
            <label className="search">
              <Search />
              <input
                ref={search}
                type="search"
                aria-label={m.search}
                placeholder={m.search}
                value={query}
                onChange={(e) => {
                  if (work || missing)
                    navigate(privateDetail ? "personal" : "library");
                  setQuery(e.target.value);
                }}
              />
              <kbd>Ctrl K</kbd>
            </label>
          )}
          <Account
            binding={binding}
            nickname={catalog.nickname}
            admin={admin}
            user={user}
            ready={store.ready}
            configured={store.configured}
            recovery={store.recovery}
            onRecovered={store.finishRecovery}
            busy={store.busy || submitting}
          />
          <button
            className={hub.importButton}
            onClick={() => show("imports")}
            title={m.imports}
            aria-label={m.imports}
          >
            <CloudDownload size={16} />
            <span>{m.imports}</span>
          </button>
          <button
            className="primary"
            disabled={!editable}
            onClick={() => show("add")}
          >
            <Plus />
            {m.add}
          </button>
        </header>

        <QueueStatus queue={queue} onOpen={openImport} />
        {catalog.error ? (
          <p role="alert" className="storage-warning">
            {m.catalogError}{" "}
            <button onClick={() => void catalog.refresh()}>{m.tryAgain}</button>
          </p>
        ) : !catalog.loaded ? (
          <p className="sync" role="status">
            {m.catalogLoading}
          </p>
        ) : null}
        {notice && (
          <p role="status" className="sync">
            {notice}
            <button aria-label={m.close} onClick={() => setNotice("")}>
              <X size={15} />
            </button>
          </p>
        )}
        {store.callbackError && !user && (
          <p role="alert" className="storage-warning">
            {m.badCallback}
          </p>
        )}
        {user && cloudStatus && (
          <div className="sync" role="status">
            <Cloud size={16} />
            <span>{m.sync[cloudStatus]}</span>
            {cloudStatus === "saveError" && (
              <button onClick={store.retrySave}>{m.retrySave}</button>
            )}
            {["conflict", "loadError", "saveError"].includes(cloudStatus) && (
              <button onClick={store.reloadCloud}>
                {cloudStatus === "loadError" ? m.retryLoad : m.discard}
              </button>
            )}
            {store.canImport && (
              <button
                onClick={() => {
                  if (window.confirm(m.confirmImport)) store.importGuest();
                }}
              >
                {m.importGuest}
              </button>
            )}
          </div>
        )}
        {!user && storageStatus === "temporary" && (
          <p className="storage-warning" role="alert">
            {m.failed}
          </p>
        )}
        {special && (
          <div className="crumb">
            <button
              onClick={() => navigate(privateDetail ? "personal" : "library")}
            >
              <ArrowLeft size={15} />
              {privateDetail ? m.personal : m.library}
            </button>
            {playlist && (
              <button onClick={() => show("playlists")}>
                <ListMusic size={16} />
                {m.playlists}
              </button>
            )}
            {author && (
              <button onClick={() => show("authors")}>
                <UserRound size={16} />
                {m.authors}
              </button>
            )}
          </div>
        )}
        {managementClient && user ? (
          <CatalogManagement
            key={user.id}
            items={catalog.items}
            userId={user.id}
            client={managementClient}
            onRemoved={(ids) => {
              void catalog.reconcileRemoved(ids);
              void refreshFeed();
            }}
            onClose={() => navigate("library")}
          />
        ) : missing ? (
          editable && <p>{m.missing}</p>
        ) : work ? (
          <section className="work-detail">
            <WorkPlayer key={work.id} video={work} />
            <div className="work-copy">
              <h1>{work.title}</h1>
              {creatorLink(work)}
              <div className="attribution">
                {record ? (
                  <>
                    <span>{m.uploader}</span>
                    {record.uploader ? (
                      <button
                        onClick={() => {
                          navigate("library");
                          setUploaders([record.uploader!]);
                        }}
                      >
                        {record.uploader}
                      </button>
                    ) : (
                      <span>{work.watchUrl ? m.unavailable : m.system}</span>
                    )}
                  </>
                ) : (
                  <>
                    <LockKeyhole size={14} />
                    {user ? m.privateOnly : m.localOnly}
                  </>
                )}
              </div>
              <div className="card-tags">
                {work.tags.map((tag) => {
                  const detail = record?.tagDetails?.find(
                    (item) => item.name === tag,
                  );
                  return (
                    <button key={tag} onClick={() => selectFromIndex(tag)}>
                      {tag}
                      {detail && <small>{m.tagCount(detail.count)}</small>}
                    </button>
                  );
                })}
                {record && (
                  <PublicTagButton
                    video={work}
                    detail
                    onOpen={() => show("workTags", work)}
                  />
                )}
              </div>
              <div className="work-actions">
                {!record && (
                  <button
                    className="primary"
                    disabled={!editable}
                    onClick={() => show("edit", work)}
                  >
                    <Pencil />
                    {m.edit}
                  </button>
                )}
                {privateDetail && (
                  <button
                    className="secondary unpublish"
                    disabled={!editable}
                    onClick={() => removePrivate(work)}
                  >
                    <Trash2 />
                    {m.remove}
                  </button>
                )}
                {!record && (
                  <button
                    className="secondary"
                    disabled={!editable}
                    onClick={() =>
                      records.has(work.id)
                        ? navigate("work", work.id)
                        : show("share", work)
                    }
                  >
                    {records.has(work.id) ? m.viewPublic : m.share}
                  </button>
                )}
                {record && admin && (
                  <button
                    className="secondary unpublish"
                    disabled={!editable}
                    onClick={unpublish}
                  >
                    <Trash2 />
                    {m.unpublish}
                  </button>
                )}
                <button
                  className="secondary"
                  disabled={!editable}
                  onClick={() => show("playlists", work)}
                >
                  <ListPlus />
                  {m.addPlaylist}
                </button>
                {bookmark(work)}
              </div>
              {(privateDetail || store.configured) && (
                <WorkFeedback
                  key={section + "/" + work.id}
                  video={work}
                  isPrivate={privateDetail}
                  canReview={
                    privateDetail ? editable : !!user && !store.recovery
                  }
                  canEditNote={
                    privateDetail
                      ? editable
                      : admin || (!!user && !store.recovery && !!record?.mine)
                  }
                  onNoteChanged={catalog.noteChanged}
                  savePrivate={async (video) => {
                    if (!editable || !privateDetail) throw new Error();
                    const next = savePrivateVideo(store.data, video, "edit");
                    if (!next || !(await store.update(next))) throw new Error();
                  }}
                />
              )}
            </div>
          </section>
        ) : (
          <>
            {!special &&
              (tab === "library" ||
                tab === "personal" ||
                tab === "updates") && (
                <LibrarySwitch
                  active={tab}
                  unread={unread}
                  onChange={(next) => navigate(next)}
                />
              )}
            <div className="heading">
              <h1>{heading}</h1>
              <span role="status">{m.count(results.length)}</span>
              <DensitySwitch />
              <label className="platform">
                <ListFilter />
                <select
                  aria-label={m.platform}
                  value={platform}
                  onChange={(e) =>
                    setPlatform(e.target.value as Platform | "all")
                  }
                >
                  {Object.entries(m.platforms).map(([key, title]) => (
                    <option key={key} value={key}>
                      {title}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
            </div>
            {tab === "updates" && (
              <FollowedChannels
                feed={feed}
                selected={filterChannel}
                onSelect={(key) => {
                  setSelectedChannel(key);
                  clearFilters();
                }}
                onImport={() => openImport("channel")}
                signedIn={!!user}
                signIn={signIn}
              />
            )}
            {tab === "personal" && (
              <p className="catalog-tip">
                <LockKeyhole size={14} />
                {user ? m.privateOnly : m.localOnly}
              </p>
            )}
            {author && (
              <AuthorIntro
                key={authorKey(author)}
                creator={author}
                library={data}
                update={update}
                disabled={!editable}
              />
            )}
            {(tab !== "updates" || entries.length > 0) && (
              <div className="filters">
                <div className="chips" role="group" aria-label={m.selectTags}>
                  <button
                    aria-pressed={!filters.length}
                    onClick={() => setFilters([])}
                  >
                    {m.all}
                  </button>
                  {chips.map((tag) => (
                    <button
                      key={tag}
                      aria-pressed={filters.includes(tag)}
                      onClick={() => toggleTag(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                {tab !== "personal" && (
                  <UploaderFilter
                    names={names}
                    selected={uploaders}
                    onChange={(next) => {
                      if (tab === "added") navigate("library");
                      setUploaders(next);
                    }}
                    onMine={user ? () => navigate("added") : undefined}
                  />
                )}
                <button
                  className="index"
                  aria-label={m.index}
                  onClick={() => show("index")}
                >
                  <Tags />
                </button>
              </div>
            )}
            {isFiltered && (
              <div className="summary">
                <span>
                  {filters.length > 1
                    ? m.and
                    : (filters[0] ??
                      (uploaders.length ? m.pickUploader : query))}
                </span>
                <button onClick={clearFilters}>
                  <X />
                  {m.clear}
                </button>
              </div>
            )}

            <section className="grid-v" aria-label={heading}>
              {visibleResults.map((video) => {
                const personal = isPrivate(video);
                const image = coverFor(video);
                const position = playlist?.videoIds.indexOf(video.id) ?? -1;
                const member = playlists.some((p) =>
                  p.videoIds.includes(video.id),
                );
                return (
                  <article
                    key={video.id}
                    draggable={!!playlist && editable && !isFiltered}
                    onDragStart={(e) => {
                      dragged.current = video.id;
                      e.dataTransfer.setData("text/plain", video.id);
                    }}
                    onDragOver={(e) => {
                      if (dragged.current) e.preventDefault();
                    }}
                    onDragEnd={() => {
                      dragged.current = null;
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragged.current) move(dragged.current, video.id);
                      dragged.current = null;
                    }}
                  >
                    <button
                      className={`cover ${video.platform}`}
                      onClick={() =>
                        navigate(personal ? "private" : "work", video.id)
                      }
                      aria-label={m.details(video.title)}
                    >
                      {image && (
                        // Remote covers stay on the provider and load only near the viewport.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={image}
                          className={hub.coverImage}
                          alt=""
                          src={image}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={(event) => {
                            event.currentTarget.hidden = true;
                          }}
                        />
                      )}
                      {!personal && unreadIds.has(video.id) && (
                        <b className={hub.new}>{feedMessages.new}</b>
                      )}
                      {!image && <Link2 size={36} />}
                      <span className="badge">
                        <span
                          className={
                            video.platform === "youtube" ? "yt" : "bili"
                          }
                        >
                          {video.platform === "youtube" ? (
                            <Play fill="currentColor" />
                          ) : (
                            <svg aria-hidden="true" viewBox="0 0 24 24">
                              <path
                                d="m6 2 4 4m8-4-4 4M5 6h14q3 0 3 3v10q0 2-3 2H5q-3 0-3-2V9q0-3 3-3Zm3 6v3m8-3v3"
                                stroke="currentColor"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                fill="none"
                              />
                            </svg>
                          )}
                        </span>
                        {m.platforms[video.platform]}
                        {personal && (
                          <LockKeyhole aria-label={m.personal} size={13} />
                        )}
                      </span>
                      {video.duration && (
                        <span className="duration">{video.duration}</span>
                      )}
                    </button>
                    <div className="id-row">
                      <code title={video.id}>
                        {video.externalId || video.id}
                      </code>
                      <button
                        className="bookmark"
                        disabled={!editable}
                        aria-label={m.listFor(video.title)}
                        aria-pressed={member}
                        onClick={() => show("playlists", video)}
                      >
                        <ListPlus />
                      </button>
                      {bookmark(video)}
                    </div>
                    <div className="title">
                      <button
                        onClick={() =>
                          navigate(personal ? "private" : "work", video.id)
                        }
                      >
                        {video.title}
                      </button>
                    </div>
                    {video.note && (
                      <p className={hub.note} title={video.note}>
                        <StickyNote aria-label={m.videoNote} size={14} />
                        <span>{video.note}</span>
                      </p>
                    )}
                    {creatorLink(video)}
                    {playlist && !isFiltered && (
                      <div className="order">
                        <span>#{position + 1}</span>
                        <button
                          disabled={!editable || position <= 0}
                          aria-label={m.earlier}
                          onClick={() =>
                            move(video.id, playlist.videoIds[position - 1])
                          }
                        >
                          <ArrowUp size={15} />
                        </button>
                        <button
                          disabled={
                            !editable ||
                            position >= playlist.videoIds.length - 1
                          }
                          aria-label={m.later}
                          onClick={() =>
                            move(video.id, playlist.videoIds[position + 1])
                          }
                        >
                          <ArrowDown size={15} />
                        </button>
                      </div>
                    )}
                    <div className="card-tags">
                      {video.tags.slice(0, 3).map((tag) => (
                        <button
                          key={tag}
                          aria-pressed={filters.includes(tag)}
                          onClick={() => toggleTag(tag)}
                        >
                          {tag}
                        </button>
                      ))}
                      {!personal ? (
                        <PublicTagButton
                          video={video}
                          onOpen={() => show("workTags", video)}
                        />
                      ) : (
                        <button
                          disabled={!editable}
                          className="tag-add"
                          aria-label={`${m.tags}：${video.title}`}
                          onClick={() => show("edit", video)}
                        >
                          <Plus />
                          {video.tags.length > 3 ? video.tags.length - 3 : null}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
            {visibleCount < results.length && (
              <div className={hub.more}>
                <button
                  className="secondary"
                  onClick={() =>
                    setRange({ key: resultKey, size: visibleCount + 48 })
                  }
                >
                  {m.more(visibleCount, results.length)}{" "}
                  <ChevronDown size={16} />
                </button>
              </div>
            )}
            {tab === "updates" &&
              !isFiltered &&
              !results.length &&
              followed.length > 0 &&
              !feed.loading &&
              catalog.loaded && <p className={hub.quiet}>{m.noUpdates}</p>}
            {!results.length &&
              editable &&
              (tab !== "updates" || isFiltered) && (
                <section className="empty">
                  <LibraryBig />
                  <h2>{isFiltered ? m.empty : m.start}</h2>
                  <p>
                    {isFiltered
                      ? m.emptyHint
                      : playlist
                        ? m.listHint
                        : tab === "saved"
                          ? m.favoriteHint
                          : tab === "personal"
                            ? m.privateHint
                            : m.addedHint}
                  </p>
                  <button
                    className="primary"
                    onClick={() =>
                      isFiltered
                        ? clearFilters()
                        : tab === "saved" || playlist
                          ? navigate("library")
                          : show("add")
                    }
                  >
                    {isFiltered
                      ? m.clear
                      : tab === "saved" || playlist
                        ? m.browse
                        : m.add}
                  </button>
                </section>
              )}
          </>
        )}
      </main>

      <nav className="mobile" aria-label={m.nav}>
        {[LayoutGrid, Bookmark, Plus, ListMusic, Ellipsis].map(
          (Icon, index) => (
            <button
              key={index}
              disabled={index === 2 && !editable}
              aria-current={
                (index === 0 &&
                  (tab === "library" || tab === "personal") &&
                  !special &&
                  !managing) ||
                (index === 4 && managing) ||
                (index === 3 && !!playlist) ||
                (index === 1 && tab === "saved")
                  ? "page"
                  : undefined
              }
              onClick={() =>
                [
                  () => navigate("library"),
                  () => navigate("saved"),
                  () => show("add"),
                  () => show("playlists"),
                  () => show("help"),
                ][index]()
              }
            >
              <Icon />
              {index === 4 && unread > 0 && (
                <b className={hub.mobileCount}>{unread}</b>
              )}
              {m.mobile[index]}
            </button>
          ),
        )}
      </nav>

      <dialog
        ref={dialog}
        aria-labelledby="panel-title"
        onCancel={(e) => {
          if (submitting) e.preventDefault();
        }}
        onClose={() => {
          setPanel("help");
          setEditing(undefined);
        }}
      >
        <div className="dialog-head">
          <h2 id="panel-title">
            {panel === "playlists" && editing
              ? m.addPlaylist
              : panel === "index"
                ? m.index
                : panel === "help"
                  ? user
                    ? m.cloudHelp
                    : m.localHelp
                  : m[panel]}
          </h2>
          <button
            disabled={submitting}
            autoFocus
            aria-label={m.close}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {(panel === "add" || panel === "imports") && (
          <AddMode
            mode={panel === "imports" ? importKind : "single"}
            editable={editable}
            onChange={(mode) =>
              mode === "single" ? show("add") : openImport(mode)
            }
          />
        )}
        {panel === "imports" ? (
          <ImportAccess
            key={importKind}
            owner={user?.id}
            admin={admin}
            signIn={signIn}
            kind={importKind}
            saveProps={{
              editable,
              personal: store.data,
              view: data,
              refreshCatalog,
              onSave: (snapshot, listId) => {
                store.update(snapshot);
                navigate("playlist", listId);
              },
            }}
            queue={queue}
            following={following}
            onFollow={(channel) => feed.follow(channel, true)}
            onView={(name) => {
              navigate("library");
              setQuery(name);
            }}
          />
        ) : panel === "help" ? (
          <>
            <div className={`more-links ${hub.moreLinks}`}>
              <button onClick={() => navigate("updates")}>
                <Bell size={18} />
                {m.updates}
                {unread > 0 && <b className={hub.notice}>{unread}</b>}
              </button>
              <button onClick={() => openImport("channel")}>
                <CloudDownload size={18} />
                {importMessages.channel}
              </button>
              <button onClick={() => openImport("playlist")}>
                <ListPlus size={18} />
                {importMessages.playlist}
              </button>
              {admin && (
                <button onClick={() => navigate("manage")}>
                  <ShieldCheck size={18} />
                  {m.manage}
                </button>
              )}
              <button onClick={() => show("authors")}>
                <UserRound size={18} />
                {m.authors}
              </button>
              <button onClick={() => show("index")}>
                <Tags size={18} />
                {m.index}
              </button>
            </div>
            <p>{m.publicInfo}</p>
            <button className="secondary" onClick={() => navigate("personal")}>
              {m.personal}
              <ChevronRight />
            </button>
            <p>{user ? m.cloudText : m.localText}</p>
            <p>{m.helpText}</p>
            <p>{m.examples}</p>
            <button
              className="secondary"
              onClick={() => {
                navigate("added");
                close();
              }}
            >
              {m.added}
              <ChevronRight />
            </button>
          </>
        ) : panel === "playlists" ? (
          <PlaylistPanel
            library={data}
            videoId={editing?.id}
            activeId={playlist?.id}
            disabled={!editable}
            onOpen={(listId) => navigate("playlist", listId)}
            onChange={(next) => {
              update(next);
              if (
                playlist &&
                !next.playlists?.some((p) => p.id === playlist.id)
              )
                navigate("library");
            }}
          />
        ) : panel === "authors" ? (
          <div className="tag-index">
            {[...authors].map(([key, name]) => (
              <button key={key} onClick={() => navigate("author", key)}>
                {name}
              </button>
            ))}
          </div>
        ) : panel === "index" ? (
          <>
            <p>{allTags.length ? m.and : m.noTags}</p>
            <div className="tag-index">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  aria-pressed={filters.includes(tag)}
                  onClick={() => selectFromIndex(tag)}
                >
                  {tag}
                  <small>{counts.get(tag)}</small>
                </button>
              ))}
            </div>
          </>
        ) : panel === "workTags" && editing ? (
          <WorkTags
            item={records.get(editing.id)}
            suggestions={tagIndex(publicVideos).allTags}
            signedIn={!!user}
            signIn={signIn}
            busy={submitting}
            error={publishError}
            onChange={changeTag}
          />
        ) : (
          <Editor
            key={editing?.id ?? "new"}
            video={editing}
            tags={
              tagIndex(visibility === "private" ? privateVideos : publicVideos)
                .allTags
            }
            duplicate={false}
            visibility={visibility}
            onVisibilityChange={
              panel === "add"
                ? (value) => {
                    setChoice(value);
                    setPublishError("");
                  }
                : undefined
            }
            signedIn={!!user}
            onSignIn={signIn}
            onExisting={(video) =>
              navigate(visibility === "private" ? "private" : "work", video.id)
            }
            busy={submitting}
            publishError={publishError}
            full={privateVideos.length >= 500}
            existing={
              visibility === "private"
                ? privateById
                : new Map(publicVideos.map((v) => [v.id, v]))
            }
            onSave={save}
            close={close}
          />
        )}
      </dialog>
    </>
  );
}
