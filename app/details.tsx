import { useState } from "react";
import { Pencil, Play, ArrowUpRight } from "lucide-react";
import { authorKey, type Library, type DemoVideo } from "@/lib/demo-library";
import { messages as m } from "@/messages/zh-CN";
import { youtubeCover } from "@/lib/youtube";

export function AuthorIntro({
  creator,
  library,
  disabled,
  update,
}: {
  creator: string;
  library: Library;
  disabled: boolean;
  update: (value: Library) => void;
}) {
  const name = authorKey(creator);
  const notes = library.authorNotes ?? [];
  const note = notes.find((n) => authorKey(n.creator) === name);
  const [draft, setDraft] = useState<string>();
  const full = !note && notes.length >= 500;
  return (
    <section className="intro" aria-label={m.profile}>
      {draft === undefined ? (
        <>
          {note && <p>{note.description}</p>}
          <button
            disabled={disabled}
            onClick={() => setDraft(note?.description ?? "")}
          >
            <Pencil size={15} />
            {note ? m.editProfile : m.noProfile}
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (full || disabled) return;
            const rest = notes.filter((n) => authorKey(n.creator) !== name);
            if (draft.trim()) rest.push({ creator, description: draft.trim() });
            update({ ...library, authorNotes: rest });
            setDraft(undefined);
          }}
        >
          <textarea
            autoFocus
            aria-label={m.profile}
            rows={4}
            maxLength={1000}
            placeholder={m.profileHint}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {full && <p role="alert">{m.maxAuthors}</p>}
          <div className="actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setDraft(undefined)}
            >
              {m.cancel}
            </button>
            <button
              type="submit"
              disabled={disabled || full}
              className="primary"
            >
              {m.save}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export function coverFor(video: DemoVideo) {
  return video.platform === "youtube" && video.watchUrl && video.externalId
    ? youtubeCover(video.externalId)
    : video.image;
}

export function WorkPlayer({ video }: { video: DemoVideo }) {
  const [playing, setPlaying] = useState(false);
  const image = coverFor(video);
  const src =
    video.platform === "youtube"
      ? "https://www.youtube-nocookie.com/embed/" +
        video.externalId +
        "?autoplay=1"
      : "https://player.bilibili.com/player.html?bvid=" +
        video.externalId +
        "&autoplay=1";
  return (
    <div className="work-media">
      {playing && video.watchUrl ? (
        <iframe
          src={src}
          referrerPolicy="strict-origin-when-cross-origin"
          title={video.title}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
        />
      ) : (
        <div
          className="poster"
          style={image ? { backgroundImage: 'url("' + image + '")' } : {}}
        >
          {video.watchUrl && (
            <button className="primary" onClick={() => setPlaying(true)}>
              <Play />
              {m.playHere}
            </button>
          )}
        </div>
      )}
      <div>
        <code>
          {m.workId} · {video.id}
        </code>
        {video.watchUrl ? (
          <a target="_blank" rel="noopener noreferrer" href={video.watchUrl}>
            {m.watch}
            <ArrowUpRight size={16} />
          </a>
        ) : (
          <span>{m.demo}</span>
        )}
      </div>
    </div>
  );
}
