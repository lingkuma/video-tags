import {
  useState,
  useEffect,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowUpRight,
  Check,
  Globe,
  LockKeyhole,
  LogIn,
  Plus,
  X,
} from "lucide-react";
import { addTag, parseVideoUrl, type DemoVideo } from "@/lib/demo-library";
import { fetchYoutubeMetadata, youtubeCover } from "@/lib/youtube";
import { fetchBilibiliMetadata } from "@/lib/bilibili";
import { editorMessages } from "@/messages/editor";
import { messages as m } from "@/messages/zh-CN";
import styles from "./editor.module.css";

type Visibility = "private" | "public";

type EditorProps = {
  video?: DemoVideo;
  tags: string[];
  duplicate: boolean;
  full: boolean;
  existing: Map<string, DemoVideo>;
  onSave: (video: DemoVideo) => void;
  visibility: Visibility;
  onVisibilityChange?: (value: Visibility) => void;
  signedIn: boolean;
  onSignIn: () => void;
  onExisting?: (video: DemoVideo) => void;
  busy?: boolean;
  publishError?: string;
  close: () => void;
};

export function Editor({
  video,
  tags,
  duplicate,
  full,
  existing,
  onSave,
  visibility,
  onVisibilityChange,
  signedIn,
  onSignIn,
  onExisting,
  busy = false,
  publishError,
  close,
}: EditorProps) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState<string>();
  const [creator, setCreator] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const target = video ?? parseVideoUrl(url);
  const isPublic = visibility === "public";
  const match =
    target && (!video || isPublic) ? existing.get(target.id) : undefined;
  const needsLogin = isPublic && !signedIn && !match;
  const notice = isPublic
    ? editorMessages.publicNotice
    : signedIn
      ? editorMessages.privateNotice
      : editorMessages.localNotice;
  const platform = target?.platform;
  const id = target?.watchUrl ? target.externalId : undefined;
  const [result, setResult] = useState<{
    id: string;
    attempt: number;
    info?: { title: string; creator: string; image?: string };
  }>();
  const missingTitle =
    !video?.title || video.title === id || video.title === m.untitled;
  const lookup = Boolean(
    !match &&
    id &&
    (attempt ||
      missingTitle ||
      !video?.creator?.trim() ||
      (platform === "bilibili" && !video.image)),
  );
  const pending = lookup && (result?.id !== id || result?.attempt !== attempt);
  const info = !pending && id && result?.id === id ? result.info : undefined;
  const displayTitle =
    title ??
    (video && !missingTitle
      ? video.title
      : (info?.title ?? video?.title ?? ""));
  const displayCreator =
    creator ?? (video?.creator.trim() || info?.creator || "");
  const image = video?.image || info?.image || "";
  const preview = id && platform === "youtube" ? youtubeCover(id) : image;

  useEffect(() => {
    if (!id || !lookup) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const metadata =
          platform === "bilibili"
            ? await fetchBilibiliMetadata(id, controller.signal)
            : await fetchYoutubeMetadata(id, controller.signal);
        if (!controller.signal.aborted)
          setResult({ id, attempt, info: metadata });
      } catch {
        if (!controller.signal.aborted) setResult({ id, attempt });
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, platform, lookup, attempt]);
  const [draft, setDraft] = useState(video?.tags ?? []);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");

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
    if (pending || busy) return;
    if (match) {
      onExisting?.(match);
      return;
    }
    if (needsLogin) return onSignIn();
    const parsed = target;
    if (!parsed) {
      setError(m.invalid);
      return;
    }
    if (!isPublic && !video && full) {
      setError(m.limit);
      return;
    }
    const selected = input.trim() ? addTag(draft, input, tags) : draft;
    if (!selected) {
      setError(m.tagError);
      return;
    }
    setError("");
    onSave({
      duration: "",
      ...parsed,
      image,
      creator: displayCreator.trim(),
      title:
        displayTitle.trim() || parsed.externalId || video?.title || m.untitled,
      tags: selected,
    });
  }

  return (
    <form onSubmit={submit} aria-busy={busy}>
      <div>
        {onVisibilityChange && (
          <fieldset
            aria-label={editorMessages.visibility}
            className={styles.options}
            disabled={busy}
          >
            {(["public", "private"] as const).map((value) => {
              const Icon = value === "private" ? LockKeyhole : Globe;
              return (
                <label key={value}>
                  <input
                    type="radio"
                    name="visibility"
                    value={value}
                    checked={visibility === value}
                    onChange={() => {
                      setError("");
                      onVisibilityChange(value);
                    }}
                  />
                  <span>
                    <Icon size={16} aria-hidden="true" />
                    {editorMessages[value]}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
        <p className={styles.notice} aria-live="polite">
          {notice}
        </p>
      </div>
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
            disabled={busy}
            maxLength={2048}
            inputMode="url"
            placeholder="https://…"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError("");
            }}
          />
          <small>{m.inputHint}</small>
        </label>
      )}
      {match ? (
        <div className={styles.match} role="status">
          <p>
            {isPublic
              ? editorMessages.publicExists
              : editorMessages.privateExists}
          </p>
          <strong>{match.title}</strong>
        </div>
      ) : (
        <>
          {target && (
            <div className="import-preview">
              {id && preview && (
                // Keep the original media URL and suppress the referring page on both platforms.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={preview}
                  className="thumb-preview"
                  style={{ objectFit: "cover" }}
                  alt=""
                  referrerPolicy="no-referrer"
                  src={preview}
                  onError={(event) => {
                    event.currentTarget.hidden = true;
                  }}
                />
              )}
              <div>
                <code>
                  {m.workId} · {target.externalId ?? target.id}
                </code>
                {id && (
                  <p role="status">
                    {pending
                      ? m.fetching
                      : info
                        ? editorMessages.fetched(m.platforms[target.platform])
                        : lookup
                          ? editorMessages.readFailed
                          : ""}
                  </p>
                )}
                {id && lookup && !pending && !info && (
                  <button
                    disabled={busy}
                    type="button"
                    onClick={() => setAttempt((n) => n + 1)}
                  >
                    {m.retry}
                  </button>
                )}
              </div>
            </div>
          )}
          <label>
            {m.title}
            <input
              maxLength={120}
              disabled={busy}
              value={displayTitle}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={m.optional}
            />
          </label>
          <label>
            {m.author}
            <input
              maxLength={120}
              disabled={busy}
              value={displayCreator}
              placeholder={m.authorHint}
              onChange={(e) => setCreator(e.target.value)}
            />
          </label>
          <fieldset disabled={busy}>
            <legend>
              {isPublic
                ? editorMessages.publicTags
                : editorMessages.privateTags}
            </legend>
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
        </>
      )}
      {(error || publishError) && <p role="alert">{error || publishError}</p>}
      <div className="actions">
        <button
          disabled={busy}
          type="button"
          className="secondary"
          onClick={close}
        >
          {m.cancel}
        </button>
        {match ? (
          <button
            type="submit"
            disabled={busy || !onExisting}
            className="primary"
          >
            <ArrowUpRight />
            {editorMessages.open}
          </button>
        ) : needsLogin ? (
          <button
            type="button"
            disabled={busy}
            className="primary"
            onClick={onSignIn}
          >
            <LogIn />
            {editorMessages.login}
          </button>
        ) : (
          <button type="submit" disabled={pending || busy} className="primary">
            <Check />
            {isPublic
              ? busy
                ? editorMessages.publishing
                : editorMessages.publish
              : video
                ? m.save
                : editorMessages.savePrivate}
          </button>
        )}
      </div>
    </form>
  );
}
