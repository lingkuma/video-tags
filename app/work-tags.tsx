import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { tagSchema } from "@/lib/demo-library";
import type { CatalogItem } from "@/lib/supabase/catalog";
import { messages as m } from "@/messages/zh-CN";

type Props = {
  item?: CatalogItem;
  suggestions: string[];
  signedIn: boolean;
  signIn: () => void;
  busy: boolean;
  error: string;
  onChange: (name: string, enabled: boolean) => Promise<boolean>;
};

export function WorkTags({
  item,
  suggestions,
  signedIn,
  signIn,
  busy,
  error,
  onChange,
}: Props) {
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");
  if (!item) return <p role="alert">{m.missing}</p>;
  const { video, tagDetails = [] } = item;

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
              {name} <small>{m.tagCount(count)}</small>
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
