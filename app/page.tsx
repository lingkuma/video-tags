"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowUpRight,
  Bookmark,
  Check,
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
  Trash2,
  X,
} from "lucide-react";
import {
  addTag,
  filterDemoVideos,
  parseVideoUrl,
  type DemoVideo,
  type Platform,
} from "@/lib/demo-library";
import { messages as m } from "@/messages/zh-CN";

import { Account } from "./account";
import { useAccountLibrary } from "./use-account-library";
const tabs = [
  ["library", LayoutGrid],
  ["saved", Bookmark],
  ["added", Link2],
] as const;
type Tab = (typeof tabs)[number][0];
type Panel = "help" | "index" | "edit" | "add";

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
  const [tab, setTab] = useState<Tab>("library");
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
  const results = filterDemoVideos(lists[tab], query, filters, platform);
  const isFiltered = Boolean(query || filters.length || platform !== "all");
  const chips = [...new Set([...filters, ...allTags.slice(0, 7)])];

  function clearFilters() {
    setQuery("");
    setPlatform("all");
    setFilters([]);
  }

  function navigate(nextTab: Tab) {
    clearFilters();
    setTab(nextTab);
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
    if (!editing) navigate("library");
    else
      setFilters((current) =>
        current.filter((tag) =>
          nextVideos.some((item) => item.tags.includes(tag)),
        ),
      );
    close();
  }

  function remove(id: string) {
    const nextVideos = videos.filter((video) => video.id !== id);
    update({
      videos: nextVideos,
      savedIds: savedIds.filter((savedId) => savedId !== id),
    });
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
    toggleTag(tag);
    close();
    window.scrollTo(0, 0);
  }

  return (
    <>
      <aside>
        <Brand />
        <nav aria-label={m.nav}>
          {tabs.map(([name, Icon]) => (
            <button
              key={name}
              aria-current={tab === name ? "page" : undefined}
              onClick={() => navigate(name)}
            >
              <Icon />
              {m[name]}
              <small>{lists[name].length}</small>
            </button>
          ))}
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
              onChange={(e) => setQuery(e.target.value)}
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
        <div className="heading">
          <h1>{m[tab]}</h1>
          <span role="status">{m.count(results.length)}</span>
          <label className="platform">
            <ListFilter />
            <select
              aria-label={m.platform}
              value={platform}
              onChange={(e) => setPlatform(e.target.value as Platform | "all")}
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
            <span>{filters.length > 1 ? m.and : filters[0]}</span>
            <button onClick={clearFilters}>
              <X />
              {m.clear}
            </button>
          </div>
        )}

        <section className="grid-v" aria-label={m[tab]}>
          {results.map((video) => {
            const saved = savedIds.includes(video.id);
            return (
              <article key={video.id}>
                <button
                  disabled={!editable}
                  className={`cover ${video.platform}`}
                  onClick={() => show("edit", video)}
                  aria-label={m.detail(video.title)}
                  style={
                    video.image
                      ? { backgroundImage: `url("${video.image}")` }
                      : {}
                  }
                >
                  {!video.image && <Link2 size={36} />}
                  <span className="badge">
                    <span
                      className={video.platform === "youtube" ? "yt" : "bili"}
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
                  <span className="duration">{video.duration || m.link}</span>
                </button>
                <div className="title">
                  <button
                    disabled={!editable}
                    onClick={() => show("edit", video)}
                  >
                    {video.title}
                  </button>
                  <button
                    disabled={!editable}
                    className="bookmark"
                    aria-label={(saved ? m.unbookmark : m.bookmark)(
                      video.title,
                    )}
                    aria-pressed={saved}
                    onClick={() => toggleSaved(video.id)}
                  >
                    <Bookmark fill={saved ? "currentColor" : "none"} />
                  </button>
                </div>
                <p className="creator">
                  {video.creator || video.externalId}
                  {!video.watchUrl && ` · ${m.demo}`}
                </p>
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
                : tab === "saved"
                  ? m.favoriteHint
                  : m.addedHint}
            </p>
            <button
              className="primary"
              onClick={() =>
                isFiltered
                  ? clearFilters()
                  : tab === "saved"
                    ? navigate("library")
                    : show("add")
              }
            >
              {isFiltered ? m.clear : tab === "saved" ? m.library : m.add}
            </button>
          </section>
        )}
      </main>

      <nav className="mobile" aria-label={m.nav}>
        {[LayoutGrid, Bookmark, Plus, Tags, HelpCircle].map((Icon, index) => (
          <button
            key={index}
            disabled={index === 2 && !editable}
            aria-current={
              (index === 0 && tab === "library") ||
              (index === 1 && tab === "saved")
                ? "page"
                : undefined
            }
            onClick={() =>
              [
                () => navigate("library"),
                () => navigate("saved"),
                () => show("add"),
                () => show("index"),
                () => show("help"),
              ][index]()
            }
          >
            <Icon />
            {m.mobile[index]}
          </button>
        ))}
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
            {panel === "index"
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
            onSave={save}
            onRemove={remove}
            close={close}
          />
        )}
      </dialog>
    </>
  );
}

type EditorProps = {
  video?: DemoVideo;
  tags: string[];
  duplicate: boolean;
  full: boolean;
  onSave: (video: DemoVideo) => void;
  onRemove: (id: string) => void;
  close: () => void;
};

function Editor({
  video,
  tags,
  duplicate,
  full,
  onSave,
  onRemove,
  close,
}: EditorProps) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState(video?.title ?? "");
  const [draft, setDraft] = useState(video?.tags ?? []);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);

  function insert(value: string) {
    const next = addTag(draft, value, tags);
    if (!next) {
      setError(m.tagError);
      return;
    }
    setError("");
    setDraft(next);
    setInput("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = video ?? parseVideoUrl(url);
    if (!parsed) {
      setError(m.invalid);
      return;
    }
    if (!video && full) {
      setError(m.limit);
      return;
    }
    const selected = input.trim() ? addTag(draft, input, tags) : draft;
    if (!selected) {
      setError(m.tagError);
      return;
    }
    onSave({
      creator: "",
      duration: "",
      image: "",
      ...parsed,
      title: title.trim() || parsed.externalId || video!.title,
      tags: selected,
    });
  }

  return (
    <form onSubmit={submit}>
      {duplicate && <p role="status">{m.duplicate}</p>}
      {video ? (
        video.watchUrl ? (
          <a href={video.watchUrl} target="_blank" rel="noopener noreferrer">
            {m.watch}
            <ArrowUpRight />
          </a>
        ) : (
          <p>
            {video.creator} · {video.duration} · {m.demo}
          </p>
        )
      ) : (
        <label>
          {m.url}
          <input
            required
            maxLength={2048}
            inputMode="url"
            placeholder="https://…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <small>{m.inputHint}</small>
        </label>
      )}
      <label>
        {m.title}
        <input
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={m.optional}
        />
      </label>
      <fieldset>
        <legend>{m.tags}</legend>
        <div className="selected">
          {draft.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-label={m.removeTag(tag)}
              onClick={() => setDraft(draft.filter((item) => item !== tag))}
            >
              {tag}
              <X />
            </button>
          ))}
        </div>
        <div className="entry">
          <input
            aria-label={m.newTag}
            placeholder={m.newTag}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                insert(input);
              }
            }}
          />
          <button
            type="button"
            className="secondary"
            disabled={!input.trim()}
            onClick={() => insert(input)}
          >
            {m.insert}
          </button>
        </div>
        <div className="suggestions">
          {tags
            .filter(
              (tag) =>
                !draft.includes(tag) &&
                tag.toLowerCase().includes(input.trim().toLowerCase()),
            )
            .slice(0, 6)
            .map((tag) => (
              <button type="button" key={tag} onClick={() => insert(tag)}>
                <Plus />
                {tag}
              </button>
            ))}
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        {video && (
          <button
            type="button"
            aria-label={m.remove}
            className="delete"
            onClick={() => setConfirm(true)}
          >
            <Trash2 />
          </button>
        )}
        <button type="button" className="secondary" onClick={close}>
          {m.cancel}
        </button>
        <button type="submit" className="primary">
          <Check />
          {m.save}
        </button>
      </div>
      {confirm && (
        <div className="actions">
          <span>{m.confirm}</span>
          <button
            className="delete"
            type="button"
            onClick={() => onRemove(video!.id)}
          >
            {m.remove}
          </button>
        </div>
      )}
    </form>
  );
}
