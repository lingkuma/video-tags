"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Bell,
  CloudDownload,
  Download,
  ListPlus,
  ListMusic,
  UserRound,
  Pencil,
  Trash2,
  LockKeyhole,
  Settings,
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
  detailTags,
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
import { RegistrationAdmin } from "./registration-admin";
import { downloadUploads } from "@/lib/upload-export";
import { useTelegramBinding } from "./telegram-route";
import { useAccountLibrary } from "./use-account-library";
import { Editor } from "./editor";
import { DensitySwitch } from "./density";
import { AddMode, QueueStatus, useImports } from "./channel-import";
import { FollowedChannels, UpdateCards } from "./followed-channels";
import { useChannelFeed } from "./use-channel-feed";
import { summarizeFeed, updateVideo } from "@/lib/channel-feed";
import { feedMessages } from "@/messages/channel-feed";
import hub from "./library-hub.module.css";
import { LibrarySwitch } from "./library-switch";
import { WorkTags } from "./work-tags";
import { PlaylistPanel } from "./playlists";

import {
  canManageCatalog,
  useCatalogRoute,
  catalogLink,
  openCatalogPage,
  openAccountCallback,
  type Section,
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
  categoryIndex,
  tagIndex,
} from "@/lib/library-view";
import { getSupabase } from "@/lib/supabase/browser";
import {
  publishWork,
  removeWork,
  setWorkTag,
  setWorkCategories,
} from "@/lib/supabase/catalog";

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
const pageTitles = {
  settings: m.settings,
  playlists: m.playlists,
  membership: m.addPlaylist,
  authors: m.authors,
  index: m.index,
  add: m.add,
  channelImport: importMessages.channel,
  playlistImport: importMessages.playlist,
  edit: m.edit,
  share: m.share,
  workTags: m.workTags,
} satisfies Partial<Record<Section, string>>;

const mobileTabs = [
  ["library", LayoutGrid],
  ["saved", Bookmark],
  ["add", Plus],
  ["playlists", ListMusic],
  ["settings", UserRound],
] as const;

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
  const total = detailTags(video).length + (video.categories?.length ?? 0);
  const more = total - 3;
  return (
    <button
      className="tag-add public-tag-button"
      aria-label={m.manageTags(video.title)}
      onClick={onOpen}
    >
      <Plus />
      {detail || !total ? m.addTag : more > 0 ? more : null}
    </button>
  );
}

export default function Home() {
  const binding = useTelegramBinding();
  const store = useAccountLibrary();
  useEffect(() => {
    if (
      store.ready &&
      (binding.token !== null || store.recovery || store.callbackError)
    ) {
      openAccountCallback();
    }
  }, [store.ready, store.recovery, store.callbackError, binding.token]);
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
  const { section, id, from, inviteCode } = useCatalogRoute(admin);
  const [showAlert, setShowAlert] = useState(false);
  const feed = useChannelFeed(store.ready && store.configured, user?.id, () =>
    setShowAlert(section !== "updates"),
  );
  const { unread, followed } = summarizeFeed(feed, "");
  const following = new Set(followed.map((c) => c.id));
  const [selectedChannel, setSelectedChannel] = useState<string | null>(null);
  const filterChannel =
    selectedChannel && following.has(selectedChannel) ? selectedChannel : null;
  const refreshCatalog = catalog.refresh;
  const refreshFeed = feed.refresh;
  const refreshImports = useCallback(
    (catalogChanged: boolean) => {
      if (catalogChanged) void refreshCatalog();
      void refreshFeed();
    },
    [refreshCatalog, refreshFeed],
  );
  const queue = useImports(!!user && !store.recovery, refreshImports);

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
  const pageTitle = (pageTitles as Partial<Record<Section, string>>)[section];
  const importing = section === "channelImport" || section === "playlistImport";
  const importKind = section === "playlistImport" ? "playlist" : "channel";
  const playlistPage =
    section === "playlists" ||
    section === "playlist" ||
    section === "membership";
  const indexSource = section === "index" ? from : null;
  const source = indexSource?.section ?? section;
  const managing = section === "manage";
  const managementClient = managing && admin ? getSupabase() : null;
  const tab: Tab =
    source === "saved" ||
    source === "added" ||
    source === "personal" ||
    source === "updates"
      ? source
      : "library";
  const { playlists = [], authorNotes = [] } = data;
  const playlist =
    source === "playlist"
      ? playlists.find((p) => p.id === (indexSource?.id ?? id))
      : undefined;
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
  const authors = new Map<string, string>();
  for (const { creator } of [...authorNotes, ...publicVideos, ...privateVideos])
    if (creator.trim()) authors.set(authorKey(creator), creator);
  const author =
    source === "author"
      ? authors.get(authorKey(indexSource?.id ?? id))
      : undefined;
  const special = ["author", "playlist", "work", "private"].includes(section);
  const missing = special && !work && !author && !playlist;
  const heading = author ?? playlist?.name ?? work?.title ?? m[tab];
  const dragged = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [filters, setFilters] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [choice, setChoice] = useState<"public" | "private">("public");
  const visibility =
    section === "add" ? choice : section === "edit" ? "private" : "public";
  const editing =
    section === "workTags"
      ? records.get(id)?.video
      : section === "membership"
        ? byId.get(id)
        : section === "edit" || section === "share"
          ? privateById.get(id)
          : undefined;
  const needsVideo = ["membership", "workTags", "edit", "share"].includes(
    section,
  );
  const mobileActive =
    playlistPage ||
    (from?.section === "playlist" &&
      (section === "work" || section === "private"))
      ? "playlists"
      : section === "add" || importing
        ? "add"
        : section === "saved"
          ? "saved"
          : pageTitle || managing || section === "added" || section === "author"
            ? "settings"
            : "library";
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
    updates:
      tab === "updates"
        ? feed.updates
            .filter((row) => !filterChannel || row.channel_id === filterChannel)
            .map(updateVideo)
        : [],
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
  const indexVideos =
    privateDetail || indexSource?.section === "private"
      ? privateVideos
      : entries;
  const { counts: categoryCounts, allCategories } = categoryIndex(indexVideos);
  const { counts, allTags } = tagIndex(
    categories.length
      ? indexVideos.filter((video) =>
          video.categories?.some((name) => categories.includes(name)),
        )
      : indexVideos,
  );
  const results = filterDemoVideos(
    byUploader(
      uploaders.length ? entries.filter((v) => !isPrivate(v)) : entries,
      records,
      uploaders,
    ),
    query,
    filters,
    platform,
    categories,
  );
  const resultKey = JSON.stringify([
    section,
    id,
    query,
    platform,
    filters,
    categories,
    uploaders,
    filterChannel,
  ]);
  const [range, setRange] = useState({ key: "", size: 48 });
  const visibleCount = range.key === resultKey ? range.size : 48;
  const visibleResults = results.slice(0, visibleCount);
  const libraryResults = tab === "updates" ? [] : visibleResults;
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
    query ||
    filters.length ||
    categories.length ||
    uploaders.length ||
    platform !== "all",
  );
  const showCategories =
    !!allCategories.length ||
    !!categories.length ||
    (section === "library" &&
      store.configured &&
      catalog.loaded &&
      !catalog.error);
  const hasFilter = (tag: string) =>
    filters.some((name) => name.toLowerCase() === tag.toLowerCase());
  const chips = [
    ...filters,
    ...allTags.slice(0, 7).filter((tag) => !hasFilter(tag)),
  ];

  function clearFilters() {
    setUploaders([]);
    setQuery("");
    setPlatform("all");
    setFilters([]);
    setCategories([]);
  }

  function navigate(nextTab: Section, key?: string) {
    setNotice("");
    setPublishError("");
    if (nextTab === "add") setChoice("public");
    if (nextTab === "updates") {
      setShowAlert(false);
      setSelectedChannel(null);
    }
    // Contextual tools return to the same filtered result set.
    if (!["membership", "workTags", "edit", "share", "index"].includes(nextTab))
      clearFilters();
    openCatalogPage(section, id, catalogLink(nextTab, key));
  }

  function back(fallback: Section = "library") {
    if (from) window.history.back();
    else navigate(fallback);
  }

  function toggleTag(tag: string, level: "category" | "tag" = "tag") {
    const setSelected = level === "category" ? setCategories : setFilters;
    setSelected((current) => {
      const rest = current.filter(
        (item) => item.toLowerCase() !== tag.toLowerCase(),
      );
      return rest.length < current.length ? rest : [...current, tag];
    });
  }

  function signIn() {
    navigate("settings");
  }

  function openImport(kind: ImportKind) {
    void queue.reload();
    navigate(kind === "playlist" ? "playlistImport" : "channelImport");
  }

  async function save(video: DemoVideo) {
    if (!editable) return;
    if (visibility === "private") {
      if (section === "edit" && editing?.id !== video.id) return;
      const next = savePrivateVideo(
        store.data,
        video,
        section === "edit" ? "edit" : "add",
      );
      if (!next) {
        setPublishError(
          privateById.has(video.id) ? m.invalidSubmission : m.personalLimit,
        );
        return;
      }
      store.update(next);
      if (section === "edit") back("personal");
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

  async function changeTag(
    change: { name: string; enabled: boolean } | { categories: string[] },
  ) {
    if (!user || !editing || submitting) return false;
    const client = getSupabase();
    if (!client) return false;
    setSubmitting(true);
    setPublishError("");
    try {
      if ("categories" in change)
        await setWorkCategories(client, editing.id, change.categories);
      else await setWorkTag(client, editing.id, change.name, change.enabled);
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

  function selectFromIndex(tag: string, level: "category" | "tag" = "tag") {
    if (
      indexSource &&
      [
        "library",
        "personal",
        "added",
        "updates",
        "saved",
        "playlist",
        "author",
      ].includes(indexSource.section)
    ) {
      toggleTag(tag, level);
      back();
    } else if (work || missing || managing || pageTitle) {
      navigate(
        privateDetail || indexSource?.section === "private"
          ? "personal"
          : "library",
      );
      if (level === "category") setCategories([tag]);
      else setFilters([tag]);
    } else {
      toggleTag(tag, level);
    }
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
            : navigate("edit", video.id)
        }
      >
        <UserRound size={14} />
        <span>{video.creator || m.noCreator}</span>
        {!video.watchUrl && <small>{m.demo}</small>}
      </button>
    );
  }
  function categoryButtons(video: DemoVideo) {
    return video.categories?.map((category) => (
      <button
        key={category}
        className="category-chip"
        title={video.categoriesManual ? m.categories : m.aiCategory(category)}
        aria-label={video.categoriesManual ? category : m.aiCategory(category)}
        aria-pressed={work ? undefined : categories.includes(category)}
        onClick={() =>
          work
            ? selectFromIndex(category, "category")
            : toggleTag(category, "category")
        }
      >
        {category}
      </button>
    ));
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
        <div className={hub.sideScroll}>
          <nav aria-label={m.nav}>
            {tabs.map(([name, Icon]) => (
              <button
                key={name}
                aria-current={section === name ? "page" : undefined}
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
              aria-current={playlistPage ? "page" : undefined}
              onClick={() => navigate("playlists")}
            >
              <ListMusic />
              {m.playlists}
              <small>{playlists.length}</small>
            </button>
            <button
              aria-current={section === "channelImport" ? "page" : undefined}
              onClick={() => openImport("channel")}
            >
              <CloudDownload />
              {importMessages.channel}
            </button>
            <button
              aria-current={section === "playlistImport" ? "page" : undefined}
              onClick={() => openImport("playlist")}
            >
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
              aria-current={
                section === "author" || section === "authors"
                  ? "page"
                  : undefined
              }
              onClick={() => navigate("authors")}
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
                aria-pressed={hasFilter(tag)}
                onClick={() => selectFromIndex(tag)}
              >
                <i />
                <span>{tag}</span>
                <small>{counts.get(tag)}</small>
              </button>
            ))}
            <button onClick={() => navigate("index")}>
              <Tags />
              {m.index}
              <ChevronRight />
            </button>
          </section>
        </div>
        <button
          className={hub.settingsButton}
          aria-current={section === "settings" ? "page" : undefined}
          onClick={signIn}
          aria-label={m.settings}
          title={m.accountTools}
        >
          <Settings size={18} />
          <span>
            {m.settings}
            <small>{m.accountTools}</small>
          </span>
        </button>
      </aside>

      <main>
        {pageTitle ? (
          <header className={hub.pageHeader}>
            <button
              aria-label={m.back}
              disabled={submitting}
              onClick={() =>
                back(section === "membership" ? "playlists" : "library")
              }
            >
              <ArrowLeft size={20} />
            </button>
            <h1>
              {section === "settings" ? (
                <>
                  <span className={hub.desktop}>{m.settings}</span>
                  <span className={hub.phone}>{m.me}</span>
                </>
              ) : (
                pageTitle
              )}
            </h1>
            {section === "membership" && (
              <button onClick={() => back("playlists")}>{m.done}</button>
            )}
          </header>
        ) : (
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
            <button
              className={hub.importButton}
              onClick={() => openImport("channel")}
              title={m.imports}
              aria-label={m.imports}
            >
              <CloudDownload size={16} />
              <span>{m.imports}</span>
            </button>
            <button
              className="primary"
              disabled={!editable}
              onClick={() => navigate("add")}
            >
              <Plus />
              {m.add}
            </button>
          </header>
        )}

        <QueueStatus queue={queue} onOpen={openImport} />
        {showAlert && unread > 0 && tab !== "updates" && (
          <div role="status" className={hub.updateNotice}>
            <Bell size={15} />
            <span>{feedMessages.alert(unread)}</span>
            <button onClick={() => navigate("updates")}>
              {feedMessages.view}
            </button>
            <button aria-label={m.close} onClick={() => setShowAlert(false)}>
              <X size={15} />
            </button>
          </div>
        )}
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
            {section === "playlist" ? (
              <button
                onClick={() =>
                  from?.section === "playlists" ? back() : navigate("playlists")
                }
              >
                <ArrowLeft size={16} />
                {m.playlists}
              </button>
            ) : section === "author" ? (
              <button
                onClick={() =>
                  from?.section === "authors" ? back() : navigate("authors")
                }
              >
                <ArrowLeft size={16} />
                {m.authors}
              </button>
            ) : from?.section === "playlist" ? (
              <button onClick={() => back()}>
                <ArrowLeft size={16} />
                {playlists.find((p) => p.id === from.id)?.name ?? m.playlists}
              </button>
            ) : (
              <button
                onClick={() => navigate(privateDetail ? "personal" : "library")}
              >
                <ArrowLeft size={15} />
                {privateDetail ? m.personal : m.library}
              </button>
            )}
          </div>
        )}
        {section === "settings" ? (
          <div className={hub.settingsGrid}>
            <Account
              key={inviteCode}
              inviteCode={inviteCode}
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

            <div className={hub.shortcuts}>
              {admin && user && <RegistrationAdmin key={user.id} />}
              <nav aria-label={m.tools}>
                <button onClick={() => navigate("updates")}>
                  <Bell />
                  {m.updates}
                  {unread > 0 && <b className={hub.notice}>{unread}</b>}
                  <ChevronRight />
                </button>
                <button onClick={() => navigate("personal")}>
                  <LockKeyhole />
                  {m.personal}
                  <ChevronRight />
                </button>
                <button onClick={() => navigate("added")}>
                  <Link2 />
                  {m.added}
                  <ChevronRight />
                </button>
                <button onClick={() => navigate("authors")}>
                  <UserRound />
                  {m.authors}
                  <ChevronRight />
                </button>
                <button onClick={() => navigate("index")}>
                  <Tags />
                  {m.index}
                  <ChevronRight />
                </button>
              </nav>
              <nav aria-label={m.imports}>
                <button onClick={() => openImport("channel")}>
                  <CloudDownload />
                  {importMessages.channel}
                  <ChevronRight />
                </button>
                <button onClick={() => openImport("playlist")}>
                  <ListPlus />
                  {importMessages.playlist}
                  <ChevronRight />
                </button>
                {admin && (
                  <button onClick={() => navigate("manage")}>
                    <ShieldCheck />
                    {m.manage}
                    <ChevronRight />
                  </button>
                )}
              </nav>
              <details>
                <summary>
                  <HelpCircle />
                  {m.help}
                  <ChevronDown />
                </summary>
                <p>{m.publicInfo}</p>
                <p>{user ? m.cloudText : m.localText}</p>
                <p>{m.helpText}</p>
                <p>{m.examples}</p>
              </details>
            </div>
          </div>
        ) : needsVideo && !editing ? (
          editable && <p>{m.missing}</p>
        ) : section === "playlists" || section === "membership" ? (
          <section
            key={section + id}
            className={hub.playlists}
            data-library-editor=""
          >
            <PlaylistPanel
              library={{ ...data, videos: personalVideos }}
              videoId={editing?.id}
              activeId={from?.section === "playlist" ? from.id : undefined}
              disabled={!editable}
              onOpen={(listId) => navigate("playlist", listId)}
              onChange={update}
            />
          </section>
        ) : pageTitle ? (
          <section
            className={`tool-page ${section === "authors" || section === "index" ? "directory" : ""}`}
            data-library-editor={
              section === "authors" || section === "index" ? undefined : ""
            }
            key={section + id}
          >
            {(section === "add" || importing) && (
              <AddMode
                mode={importing ? importKind : "single"}
                editable={editable}
                onChange={(mode) =>
                  mode === "single" ? navigate("add") : openImport(mode)
                }
              />
            )}
            {importing ? (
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
            ) : section === "authors" ? (
              <div className="tag-index">
                {!authors.size && <p>{m.noAuthors}</p>}
                {[...authors].map(([key, name]) => (
                  <button key={key} onClick={() => navigate("author", key)}>
                    {name}
                  </button>
                ))}
              </div>
            ) : section === "index" ? (
              <>
                {allCategories.length > 0 && (
                  <>
                    <p>{m.matchCategory}</p>
                    <div className="tag-index category-index">
                      {allCategories.map((category) => (
                        <button
                          key={category}
                          aria-pressed={categories.includes(category)}
                          onClick={() => selectFromIndex(category, "category")}
                        >
                          {category}
                          <small>{categoryCounts.get(category)}</small>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <p>{allTags.length ? m.and : m.noTags}</p>
                <div className="tag-index">
                  {allTags.map((tag) => (
                    <button
                      key={tag}
                      aria-pressed={hasFilter(tag)}
                      onClick={() => selectFromIndex(tag)}
                    >
                      {tag}
                      <small>{counts.get(tag)}</small>
                    </button>
                  ))}
                </div>
              </>
            ) : section === "workTags" && editing ? (
              <WorkTags
                item={records.get(editing.id)}
                suggestions={tagIndex(publicVideos).allTags}
                signedIn={!!user}
                signIn={signIn}
                busy={submitting}
                error={publishError}
                onChange={(name, enabled) => changeTag({ name, enabled })}
                onCategories={
                  admin || records.get(editing.id)?.mine
                    ? (categories) => changeTag({ categories })
                    : undefined
                }
              />
            ) : !store.editable || !catalog.loaded ? null : (
              <Editor
                key={editing?.id ?? "new"}
                video={editing}
                tags={
                  tagIndex(
                    visibility === "private" ? privateVideos : publicVideos,
                  ).allTags
                }
                duplicate={false}
                visibility={visibility}
                onVisibilityChange={
                  section === "add"
                    ? (value) => {
                        setChoice(value);
                        setPublishError("");
                      }
                    : undefined
                }
                signedIn={!!user}
                onSignIn={signIn}
                onExisting={(video) =>
                  navigate(
                    visibility === "private" ? "private" : "work",
                    video.id,
                  )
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
                close={() => back()}
              />
            )}
          </section>
        ) : managementClient && user ? (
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
              {work.aiPending && (
                <p className="catalog-tip" role="status">
                  {m.aiPending}
                </p>
              )}
              {!!work.categories?.length && (
                <div className="card-tags work-categories">
                  <span className="facet-label">
                    {work.categoriesManual ? m.categories : m.aiCategories}
                  </span>
                  {categoryButtons(work)}
                </div>
              )}
              <div className="card-tags">
                {!!work.categories?.length && (
                  <span className="facet-label">{m.detailTags}</span>
                )}
                {detailTags(work).map((tag) => {
                  const detail = record?.tagDetails?.find(
                    (item) => item.name === tag,
                  );
                  const inferred = work.aiTags?.some(
                    (name) => name.toLowerCase() === tag.toLowerCase(),
                  );
                  return (
                    <button key={tag} onClick={() => selectFromIndex(tag)}>
                      {tag}
                      {inferred && (
                        <small className="ai-marker" title={m.aiTagHint}>
                          {m.ai}
                        </small>
                      )}
                      {detail && <small>{m.tagCount(detail.count)}</small>}
                    </button>
                  );
                })}
                {record && (
                  <PublicTagButton
                    video={work}
                    detail
                    onOpen={() => navigate("workTags", work.id)}
                  />
                )}
              </div>
              <div className="work-actions">
                {!record && (
                  <button
                    className="primary"
                    disabled={!editable}
                    onClick={() => navigate("edit", work.id)}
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
                        : !user
                          ? signIn()
                          : navigate("share", work.id)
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
                  onClick={() => navigate("membership", work.id)}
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
            {section === "added" &&
              user &&
              !store.recovery &&
              catalog.loaded &&
              !catalog.error && (
                <div className="flex flex-wrap items-center gap-2 my-3">
                  <button
                    className="secondary"
                    disabled={!lists.added.length}
                    onClick={() => downloadUploads(lists.added)}
                  >
                    <Download size={16} aria-hidden="true" />
                    {m.exportUploads(lists.added.length)}
                  </button>
                  {isFiltered && (
                    <button
                      className="secondary"
                      disabled={!results.length}
                      onClick={() => downloadUploads(results)}
                    >
                      {m.exportFiltered(results.length)}
                    </button>
                  )}
                </div>
              )}
            {tab !== "updates" && showCategories && (
              <div className="filters category-filters">
                <span className="facet-label">{m.categories}</span>
                <div
                  className="chips"
                  role="group"
                  aria-label={m.matchCategory}
                >
                  <button
                    aria-pressed={!categories.length}
                    onClick={() => setCategories([])}
                  >
                    {m.all}
                  </button>
                  {allCategories.map((category) => (
                    <button
                      key={category}
                      aria-pressed={categories.includes(category)}
                      onClick={() => toggleTag(category, "category")}
                    >
                      {category}
                    </button>
                  ))}
                  {!allCategories.length && (
                    <span className="category-hint">{m.categoryHint}</span>
                  )}
                </div>
              </div>
            )}
            {tab !== "updates" && (
              <div className="filters">
                {showCategories && (
                  <span className="facet-label">{m.detailTags}</span>
                )}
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
                      aria-pressed={hasFilter(tag)}
                      onClick={() => toggleTag(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                {tab !== "personal" && (
                  <UploaderFilter
                    key={JSON.stringify([section, id, uploaders])}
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
                  onClick={() => navigate("index")}
                >
                  <Tags />
                </button>
              </div>
            )}
            <div id="uploader-options" />
            {isFiltered && (
              <div className="summary">
                <span>
                  {[
                    categories.join(m.or),
                    filters.join(" + "),
                    uploaders.length ? m.pickUploader : "",
                    query.trim(),
                    platform !== "all" ? m.platforms[platform] : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <button onClick={clearFilters}>
                  <X />
                  {m.clear}
                </button>
              </div>
            )}

            <section className="grid-v" aria-label={heading}>
              {tab === "updates" && (
                <UpdateCards videos={visibleResults} feed={feed} />
              )}
              {libraryResults.map((video) => {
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
                        onClick={() => navigate("membership", video.id)}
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
                      {categoryButtons(video)}
                      {detailTags(video)
                        .slice(0, 3 - (video.categories?.length ?? 0))
                        .map((tag) => (
                          <button
                            key={tag}
                            aria-pressed={hasFilter(tag)}
                            onClick={() => toggleTag(tag)}
                          >
                            {tag}
                          </button>
                        ))}
                      {!personal ? (
                        <PublicTagButton
                          video={video}
                          onOpen={() => navigate("workTags", video.id)}
                        />
                      ) : (
                        <button
                          disabled={!editable}
                          className="tag-add"
                          aria-label={`${m.tags}：${video.title}`}
                          onClick={() => navigate("edit", video.id)}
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
              !feed.error && <p className={hub.quiet}>{m.noUpdates}</p>}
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
                          : navigate("add")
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
        {mobileTabs.map(([name, Icon], index) => (
          <button
            key={name}
            disabled={name === "add" && !editable}
            aria-current={mobileActive === name ? "page" : undefined}
            onClick={() => navigate(name)}
          >
            <Icon />
            {name === "settings" && unread > 0 && (
              <b className={hub.mobileCount}>{unread}</b>
            )}
            {m.mobile[index]}
          </button>
        ))}
      </nav>
    </>
  );
}
