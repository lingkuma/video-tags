"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ListPlus,
  ListMusic,
  UserRound,
  Pencil,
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
  Tags,
  X,
} from "lucide-react";
import {
  authorKey,
  removeVideo,
  filterDemoVideos,
  type DemoVideo,
  type Platform,
} from "@/lib/demo-library";
import { messages as m } from "@/messages/zh-CN";

import { Account } from "./account";
import { useAccountLibrary } from "./use-account-library";
import { Editor } from "./editor";
import { PlaylistPanel } from "./playlists";

import { useCatalogRoute, catalogLink } from "./catalog-route";
import { AuthorIntro, WorkPlayer, coverFor } from "./details";

const tabs = [
  ["library", LayoutGrid],
  ["saved", Bookmark],
  ["added", Link2],
] as const;
type Tab = (typeof tabs)[number][0];
type Panel = "help" | "index" | "edit" | "add" | "playlists" | "authors";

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

export default function Home() {
  const store = useAccountLibrary();
  return <LibraryView key={store.user?.id ?? "guest"} store={store} />;
}

function LibraryView({
  store,
}: {
  store: ReturnType<typeof useAccountLibrary>;
}) {
  const { data, storageStatus, cloudStatus, user, update, editable } = store;
  const { section, id } = useCatalogRoute();
  const tab: Tab =
    section === "saved" || section === "added" ? section : "library";
  const { playlists = [], authorNotes = [] } = data;
  const playlist =
    section === "playlist" ? playlists.find((p) => p.id === id) : undefined;
  const byId = new Map(data.videos.map((v) => [v.id, v]));
  const work = section === "work" ? byId.get(id) : undefined;
  const authors = new Map<string, string>();
  for (const { creator } of [...authorNotes, ...data.videos])
    if (creator.trim()) authors.set(authorKey(creator), creator);
  const author = section === "author" ? authors.get(authorKey(id)) : undefined;
  const special = ["author", "playlist", "work"].includes(section);
  const missing = special && !work && !author && !playlist;
  const heading = author ?? playlist?.name ?? work?.title ?? m[tab];
  const dragged = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [filters, setFilters] = useState<string[]>([]);
  const [panel, setPanel] = useState<Panel>("help");
  const [editing, setEditing] = useState<DemoVideo>();
  const [duplicate, setDuplicate] = useState(false);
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
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, []);

  const { videos, savedIds } = data;
  const counts = new Map<string, number>();
  for (const video of videos) {
    for (const tag of video.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const allTags = [...counts.keys()].sort(
    (a, b) => counts.get(b)! - counts.get(a)!,
  );
  const lists = {
    library: videos,
    saved: videos.filter((video) => savedIds.includes(video.id)),
    added: videos.filter((video) => video.watchUrl),
  };
  const entries = playlist
    ? playlist.videoIds.flatMap((key) => byId.get(key) ?? [])
    : author
      ? videos.filter((v) => authorKey(v.creator) === authorKey(author))
      : lists[tab];
  const results = filterDemoVideos(entries, query, filters, platform);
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
  const isFiltered = Boolean(query || filters.length || platform !== "all");
  const chips = [...new Set([...filters, ...allTags.slice(0, 7)])];

  function clearFilters() {
    setQuery("");
    setPlatform("all");
    setFilters([]);
  }

  function navigate(nextTab: Parameters<typeof catalogLink>[0], key?: string) {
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

  function show(kind: Panel, video?: DemoVideo) {
    if ((kind === "add" || kind === "edit") && !editable) return;
    setPanel(kind);
    setEditing(video);
    setDuplicate(false);
    dialog.current?.showModal();
  }

  function close() {
    dialog.current?.close();
  }

  function save(video: DemoVideo) {
    const existing = videos.find((item) => item.id === video.id);
    if (!editing && existing) {
      setPanel("edit");
      setEditing(existing);
      setDuplicate(true);
      return;
    }

    const nextVideos = editing
      ? videos.map((item) => (item.id === video.id ? video : item))
      : [video, ...videos];
    update({ ...data, videos: nextVideos });
    if (
      !editing ||
      (author &&
        entries.length === 1 &&
        authorKey(video.creator) !== authorKey(author))
    )
      navigate("library");
    else
      setFilters((current) =>
        current.filter((tag) =>
          nextVideos.some((item) => item.tags.includes(tag)),
        ),
      );
    close();
  }

  function remove(id: string) {
    update(removeVideo(data, id));
    if (
      work ||
      (author &&
        !authorNotes.some((n) => authorKey(n.creator) === authorKey(author)) &&
        entries.length === 1)
    )
      navigate("library");
    clearFilters();
    close();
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
    if (work || missing) {
      navigate("library");
      setFilters([tag]);
      return;
    }
    toggleTag(tag);
    close();
    window.scrollTo(0, 0);
  }

  function creatorLink(video: DemoVideo) {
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
              aria-current={!special && tab === name ? "page" : undefined}
              onClick={() => navigate(name)}
            >
              <Icon />
              {m[name]}
              <small>{lists[name].length}</small>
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
          <label className="search">
            <Search />
            <input
              ref={search}
              type="search"
              aria-label={m.search}
              placeholder={m.search}
              value={query}
              onChange={(e) => {
                if (work || missing) navigate("library");
                setQuery(e.target.value);
              }}
            />
            <kbd>Ctrl K</kbd>
          </label>
          <Account
            user={user}
            ready={store.ready}
            configured={store.configured}
            recovery={store.recovery}
            onRecovered={store.finishRecovery}
            busy={store.busy}
          />
          <button
            className="primary"
            disabled={!editable}
            onClick={() => show("add")}
          >
            <Plus />
            {m.add}
          </button>
        </header>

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
            <button onClick={() => navigate("library")}>
              <ArrowLeft size={15} />
              {m.library}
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
        {missing ? (
          editable && <p>{m.missing}</p>
        ) : work ? (
          <section className="work-detail">
            <WorkPlayer key={work.id} video={work} />
            <div className="work-copy">
              <h1>{work.title}</h1>
              {creatorLink(work)}
              <div className="card-tags">
                {work.tags.map((tag) => (
                  <button key={tag} onClick={() => selectFromIndex(tag)}>
                    {tag}
                  </button>
                ))}
              </div>
              <div className="work-actions">
                <button
                  className="primary"
                  disabled={!editable}
                  onClick={() => show("edit", work)}
                >
                  <Pencil />
                  {m.edit}
                </button>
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
            </div>
          </section>
        ) : (
          <>
            <div className="heading">
              <h1>{heading}</h1>
              <span role="status">{m.count(results.length)}</span>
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
            {author && (
              <AuthorIntro
                key={authorKey(author)}
                creator={author}
                library={data}
                update={update}
                disabled={!editable}
              />
            )}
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
              <button
                className="index"
                aria-label={m.index}
                onClick={() => show("index")}
              >
                <Tags />
              </button>
            </div>
            {isFiltered && (
              <div className="summary">
                <span>
                  {filters.length > 1 ? m.and : (filters[0] ?? query)}
                </span>
                <button onClick={clearFilters}>
                  <X />
                  {m.clear}
                </button>
              </div>
            )}

            <section className="grid-v" aria-label={heading}>
              {results.map((video) => {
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
                      onClick={() => navigate("work", video.id)}
                      aria-label={m.details(video.title)}
                      style={
                        image ? { backgroundImage: `url("${image}")` } : {}
                      }
                    >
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
                      <button onClick={() => navigate("work", video.id)}>
                        {video.title}
                      </button>
                    </div>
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
                      <button
                        disabled={!editable}
                        className="tag-add"
                        aria-label={`${m.tags}：${video.title}`}
                        onClick={() => show("edit", video)}
                      >
                        <Plus />
                        {video.tags.length > 3 ? video.tags.length - 3 : null}
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>
            {!results.length && editable && (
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
                (index === 0 && tab === "library" && !special) ||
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
              {m.mobile[index]}
            </button>
          ),
        )}
      </nav>

      <dialog
        ref={dialog}
        aria-labelledby="panel-title"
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
          <button autoFocus aria-label={m.close} onClick={close}>
            <X />
          </button>
        </div>
        {panel === "help" ? (
          <>
            <div className="more-links">
              <button onClick={() => show("authors")}>
                <UserRound size={18} />
                {m.authors}
              </button>
              <button onClick={() => show("index")}>
                <Tags size={18} />
                {m.index}
              </button>
            </div>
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
            <p>{m.and}</p>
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
        ) : (
          <Editor
            key={editing?.id ?? "new"}
            video={editing}
            tags={allTags}
            duplicate={duplicate}
            full={videos.length >= 500}
            existing={byId}
            onSave={save}
            onRemove={remove}
            close={close}
          />
        )}
      </dialog>
    </>
  );
}
