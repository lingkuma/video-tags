import {
  useState,
  useEffect,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ArrowUpRight, Trash2, Check, Plus, X } from "lucide-react";
import { addTag, parseVideoUrl, type DemoVideo } from "@/lib/demo-library";
import { fetchYoutubeMetadata, youtubeCover } from "@/lib/youtube";
import { messages as m } from "@/messages/zh-CN";

type EditorProps = {
  video?: DemoVideo;
  tags: string[];
  duplicate: boolean;
  full: boolean;
  existing: Map<string, DemoVideo>;
  onSave: (video: DemoVideo) => void;
  onRemove: (id: string) => void;
  close: () => void;
};

export function Editor({
  video,
  tags,
  duplicate,
  full,
  existing,
  onSave,
  onRemove,
  close,
}: EditorProps) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState<string>();
  const [creator, setCreator] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const target = video ?? parseVideoUrl(url);
  const id =
    target?.platform === "youtube" && target.watchUrl
      ? target.externalId
      : undefined;
  const [result, setResult] = useState<{
    id: string;
    attempt: number;
    info?: { title: string; creator: string };
  }>();
  const lookup = Boolean(
    id && (attempt || !video || !video.creator || video.title === id),
  );
  const pending = lookup && (result?.id !== id || result?.attempt !== attempt);
  const info = !pending && id && result?.id === id ? result.info : undefined;
  const displayTitle =
    title ??
    (video && video.title !== id
      ? video.title
      : (info?.title ?? video?.title ?? ""));
  const displayCreator = creator ?? (video?.creator || info?.creator || "");

  useEffect(() => {
    if (!id || !lookup) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const metadata = await fetchYoutubeMetadata(id, controller.signal);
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
  }, [id, lookup, attempt]);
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
    if (pending) return;
    const parsed = target;
    if (!parsed) {
      setError(m.invalid);
      return;
    }
    if (!video && full && !existing.has(parsed.id)) {
      setError(m.limit);
      return;
    }
    const selected = input.trim() ? addTag(draft, input, tags) : draft;
    if (!selected) {
      setError(m.tagError);
      return;
    }
    onSave({
      duration: "",
      image: "",
      ...parsed,
      creator: displayCreator.trim(),
      title:
        displayTitle.trim() || parsed.externalId || video?.title || m.untitled,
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
      {target && (
        <div className="import-preview">
          {id && (
            <div
              className="thumb-preview"
              style={{ backgroundImage: 'url("' + youtubeCover(id) + '")' }}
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
                    ? m.fetched
                    : lookup
                      ? m.fetchFailed
                      : ""}
              </p>
            )}
            {id && lookup && !pending && !info && (
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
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
          value={displayTitle}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={m.optional}
        />
      </label>
      <label>
        {m.author}
        <input
          maxLength={120}
          value={displayCreator}
          placeholder={m.authorHint}
          onChange={(e) => setCreator(e.target.value)}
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
        <button type="submit" disabled={pending} className="primary">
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
