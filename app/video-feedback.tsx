import { useState } from "react";
import { LockKeyhole, MessageSquare, Pencil, StickyNote } from "lucide-react";
import type { WorkReview } from "@/lib/supabase/feedback";
import { feedbackMessages as m } from "@/messages/feedback";
import styles from "./video-feedback.module.css";

type Visibility = WorkReview["visibility"];
type Props = {
  note: string;
  canEditNote: boolean;
  isPrivate: boolean;
  canReview: boolean;
  reviews: WorkReview[];
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  onSaveNote: (note: string) => Promise<void>;
  onSaveReview: (visibility: Visibility, body: string) => Promise<void>;
};

function Entry({
  kind,
  value,
  editable,
  count,
  save,
}: {
  kind: Visibility | "globalNote" | "localNote";
  value: string;
  editable: boolean;
  count?: number;
  save: (body: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = m[kind];
  const personal = kind === "private" || kind === "localNote";
  const limit = kind === "private" || kind === "public" ? 2000 : 500;
  const Icon = personal
    ? LockKeyhole
    : kind === "public"
      ? MessageSquare
      : StickyNote;

  async function submit(body: string) {
    if (!editable || busy || body === value || body.length > limit) return;
    if (!body && !window.confirm(m.confirm(copy.title))) return;
    setBusy(true);
    setFailed(false);
    try {
      await save(body);
      setDraft(undefined);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.entry} aria-label={copy.title}>
      <div className={styles.heading}>
        <Icon size={16} aria-hidden />
        <h2>{copy.title}</h2>
        {personal && <span>{m.privateOnly}</span>}
        {count !== undefined && <span>{count}</span>}
        {editable && draft === undefined && (
          <button
            type="button"
            className={styles.edit}
            aria-label={value ? m.edit + copy.title : undefined}
            onClick={() => setDraft(value)}
          >
            <Pencil size={14} aria-hidden />
            {value ? m.edit : copy.add}
          </button>
        )}
      </div>
      {editable && draft !== undefined ? (
        <form
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) void submit(draft.trim());
          }}
        >
          <label>
            {copy.hint}
            <textarea
              autoFocus
              aria-label={copy.title}
              maxLength={limit}
              rows={3}
              disabled={busy}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setFailed(false);
              }}
            />
          </label>
          {failed && <p role="alert">{m.saveFailed}</p>}
          <div className={styles.actions}>
            <span>
              {draft.length}/{limit}
            </span>
            {value && (
              <button
                type="button"
                className={styles.remove}
                aria-label={m.remove + copy.title}
                disabled={busy}
                onClick={() => void submit("")}
              >
                {m.remove}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setFailed(false);
                setDraft(undefined);
              }}
            >
              {m.cancel}
            </button>
            <button
              className="primary"
              type="submit"
              disabled={busy || !draft.trim() || draft.trim() === value}
            >
              {busy ? m.saving : copy.save}
            </button>
          </div>
        </form>
      ) : (
        value && (
          <p className={styles.text}>
            {kind === "public" && <strong>{m.mine}</strong>}
            {value}
          </p>
        )
      )}
    </section>
  );
}

export function VideoFeedback({
  note,
  canEditNote,
  isPrivate,
  canReview,
  reviews,
  loading,
  loadError,
  onRetry,
  onSaveNote,
  onSaveReview,
}: Props) {
  const shared = reviews.filter((review) => review.visibility === "public");
  const personal = reviews.find(
    (review) => review.mine && review.visibility === "private",
  );
  const ownPublic = shared.find((review) => review.mine);
  return (
    <div className={styles.feedback} role="group" aria-label={m.title}>
      {(isPrivate || note.trim() || canEditNote) && (
        <Entry
          kind={isPrivate ? "localNote" : "globalNote"}
          editable={canEditNote}
          value={note}
          save={onSaveNote}
        />
      )}
      {loading ? (
        <p role="status">{m.loading}</p>
      ) : (
        loadError && (
          <p role="alert">
            {m.loadFailed}
            <button type="button" onClick={onRetry}>
              {m.retry}
            </button>
          </p>
        )
      )}
      <div hidden={loading || loadError}>
        {(isPrivate || canReview) && (
          <Entry
            kind="private"
            editable={canReview}
            value={personal?.body ?? ""}
            save={(body) => onSaveReview("private", body)}
          />
        )}
        {!isPrivate && (
          <>
            <Entry
              kind="public"
              editable={canReview}
              count={shared.length}
              value={ownPublic?.body ?? ""}
              save={(body) => onSaveReview("public", body)}
            />
            {shared
              .filter((review) => !review.mine)
              .map((review, index) => (
                <article className={styles.review} key={index}>
                  <div className={styles.byline}>
                    <strong>{review.author || m.unknownAuthor}</strong>
                    <time dateTime={review.updatedAt}>
                      {new Date(review.updatedAt).toLocaleDateString("zh-CN")}
                    </time>
                  </div>
                  <p className={styles.text}>{review.body}</p>
                </article>
              ))}
            {!shared.length && <p className={styles.hint}>{m.empty}</p>}
            {!canReview && <p className={styles.hint}>{m.guest}</p>}
          </>
        )}
      </div>
    </div>
  );
}
