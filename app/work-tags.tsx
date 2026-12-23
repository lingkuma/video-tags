import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { tagSchema } from "@/lib/demo-library";
import type { CatalogItem } from "@/lib/supabase/catalog";
import { messages as m } from "@/messages/zh-CN";
import { categories } from "@/supabase/functions/_shared/categories";

type Props = {
  item?: CatalogItem;
  suggestions: string[];
  signedIn: boolean;
  signIn: () => void;
  busy: boolean;
  error: string;
  onChange: (name: string, enabled: boolean) => Promise<boolean>;
  onCategories?: (next: string[]) => Promise<boolean>;
};

export function WorkTags({
  item,
  suggestions,
  signedIn,
  signIn,
  busy,
  error,
  onChange,
  onCategories,
}: Props) {
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");
  if (!item) return <p role="alert">{m.missing}</p>;
  const { video, tagDetails = [] } = item;
  const selected = video.categories ?? [];
  const aiSuggestions = video.aiTags?.filter(
    (label) =>
      !tagDetails.some(
        ({ name }) => name.toLowerCase() === label.toLowerCase(),
      ),
  );

  async function change(raw: string, enabled: boolean) {
    if (busy) return;
    const parsed = tagSchema.safeParse(raw);
    if (!parsed.success) return setStatus(m.tagError);
    const key = parsed.data.toLowerCase();
    const current = tagDetails.find((t) => t.name.toLowerCase() === key);
    if (enabled && current?.mine) return setStatus(m.marked);
    if (enabled && !current && video.tags.length >= 20)
      return setStatus(m.tagError);
    const name =
      current?.name ??
      suggestions.find((t) => t.toLowerCase() === key) ??
      parsed.data;
    setStatus("");
    if (await onChange(name, enabled)) {
      setInput("");
      setStatus(enabled ? m.tagged : m.untagged);
    }
  }

  return (
    <form
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (signedIn && input.trim()) void change(input, true);
      }}
    >
      <p>{video.title}</p>
      {video.aiPending && <p role="status">{m.aiPending}</p>}
      {!!selected.length && (
        <p>
          {video.categoriesManual ? m.categories : m.aiCategories} ·{" "}
          {selected.join(" / ")}
        </p>
      )}
      {signedIn && onCategories && (
        <details>
          <summary>{m.editCategories}</summary>
          <p>{m.categoryEditHint}</p>
          <div className="tag-index category-index">
            {categories.map((name) => {
              const active = selected.includes(name);
              const next = active
                ? selected.filter((category) => category !== name)
                : name === "其他" || selected.includes("其他")
                  ? [name]
                  : [...selected, name];
              return (
                <button
                  type="button"
                  key={name}
                  disabled={
                    busy ||
                    next.length > 2 ||
                    (!next.length && !video.categoriesManual)
                  }
                  aria-pressed={active}
                  onClick={() => {
                    setStatus("");
                    void onCategories(next);
                  }}
                >
                  {name}
                </button>
              );
            })}
            {video.categoriesManual && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onCategories([])}
              >
                {m.resetCategories}
              </button>
            )}
          </div>
        </details>
      )}
      {!!aiSuggestions?.length && (
        <div className="card-tags">
          <span className="facet-label">{m.aiDetailTags}</span>
          {aiSuggestions.map((tag) => (
            <button
              type="button"
              key={tag}
              disabled={!signedIn || busy}
              onClick={() => change(tag, true)}
            >
              {signedIn && <Plus size={14} />}
              {tag}
            </button>
          ))}
        </div>
      )}
      {signedIn && <p>{m.publicTagHint}</p>}
      {tagDetails.length > 0 && (
        <div className="tag-index">
          {tagDetails.map(({ name, mine, count }) => (
            <button
              type="button"
              key={name}
              aria-pressed={mine}
              disabled={!signedIn || busy}
              onClick={() => change(name, !mine)}
            >
              {mine && <Check size={15} />}
              {name}
              {video.aiTags?.some(
                (tag) => tag.toLowerCase() === name.toLowerCase(),
              ) && (
                <small className="ai-marker" title={m.aiTagHint}>
                  {m.ai}
                </small>
              )}
              <small>{m.tagCount(count)}</small>
            </button>
          ))}
        </div>
      )}
      {signedIn ? (
        <fieldset disabled={busy}>
          <legend>{m.addTag}</legend>
          <div className="entry">
            <input
              aria-label={m.newTag}
              value={input}
              placeholder={m.newTag}
              onChange={(event) => {
                setInput(event.target.value);
                setStatus("");
              }}
            />
            <button
              className="secondary"
              type="submit"
              disabled={!input.trim()}
            >
              {m.addTag}
            </button>
          </div>
          <div className="suggestions">
            {suggestions
              .filter(
                (tag) =>
                  !video.tags.includes(tag) &&
                  !aiSuggestions?.includes(tag) &&
                  tag.toLowerCase().includes(input.trim().toLowerCase()),
              )
              .slice(0, 6)
              .map((tag) => (
                <button type="button" key={tag} onClick={() => setInput(tag)}>
                  <Plus />
                  {tag}
                </button>
              ))}
          </div>
        </fieldset>
      ) : (
        <button className="primary" type="button" onClick={signIn}>
          {m.tagSignIn}
        </button>
      )}
      {error ? <p role="alert">{error}</p> : <p role="status">{status}</p>}
    </form>
  );
}
