import { useState, type FormEvent } from "react";
import { ChevronRight, ListMusic, Pencil, Plus, Trash2 } from "lucide-react";
import { MAX_PLAYLISTS, type Library } from "@/lib/demo-library";
import { updatePlaylist, type PlaylistAction } from "@/lib/playlists";
import { playlistMessages as m } from "@/messages/playlists";
import { coverFor } from "./details";
import s from "./playlists.module.css";

type Props = {
  library: Library;
  videoId?: string;
  activeId?: string;
  onChange: (next: Library) => void;
  onOpen: (id: string) => void;
  disabled: boolean;
};

export function PlaylistPanel({
  library,
  videoId,
  activeId,
  onChange,
  onOpen,
  disabled,
}: Props) {
  const lists = library.playlists ?? [];
  const [managing, setManaging] = useState(false);
  const [editing, setEditing] = useState<{
    id: string;
    type: "rename" | "delete";
  }>();
  const [error, setError] = useState<string>();
  const videos = new Map(library.videos.map((item) => [item.id, item]));
  const video = videoId && videos.get(videoId);

  function edit(next?: typeof editing) {
    setError(undefined);
    setEditing(next);
  }

  function apply(action: PlaylistAction) {
    if (disabled) return false;
    const result = updatePlaylist(library, action);
    if (result.error) {
      setError(m[result.error]);
      return false;
    }
    if (library !== result.library) onChange(result.library);
    if (action.type === "delete" && !result.library.playlists?.length)
      setManaging(false);
    edit();
    return true;
  }

  function save(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "");
    if (id) {
      apply({ type: "rename", id, name });
    } else if (!crypto.randomUUID) {
      setError(m.insecure);
    } else if (
      apply({ type: "create", id: crypto.randomUUID(), name, videoId })
    ) {
      form.reset();
    }
  }

  return (
    <div className={videoId ? s.panel : `${s.panel} ${s.overview}`}>
      {video && <p className={s.video}>{video.title}</p>}
      {videoId && <p>{m.multiple}</p>}
      {lists.length < MAX_PLAYLISTS ? (
        <form className={s.form} onSubmit={(event) => save(event)}>
          <input
            aria-label={m.newName}
            name="name"
            autoComplete="off"
            maxLength={40}
            placeholder={m.newName}
            disabled={disabled}
            onFocus={() => edit()}
          />
          <button className="primary" disabled={disabled} type="submit">
            {!videoId && <Plus aria-hidden="true" />}
            {videoId ? m.createWithVideo : m.create}
          </button>
        </form>
      ) : (
        <p>{m.limit}</p>
      )}
      {!editing && error && <p role="alert">{error}</p>}
      {!videoId &&
        (lists.length ? (
          <div className={s.toolbar}>
            <span>{m.total(lists.length)}</span>
            <button
              type="button"
              disabled={disabled && !managing}
              onClick={() => {
                edit();
                setManaging(!managing);
              }}
            >
              {managing ? m.done : m.manage}
            </button>
          </div>
        ) : (
          <div className="empty">
            <ListMusic aria-hidden="true" />
            <h2>{m.empty}</h2>
            <p>{m.hint}</p>
          </div>
        ))}
      <ul className={s.lists}>
        {lists.map(({ id, name, videoIds }) => {
          const first = videos.get(videoIds[0]);
          const image = first && coverFor(first);
          const info = (
            <span className={s.info}>
              <span>{name}</span>
              <small>
                {activeId === id && <b>{m.current}</b>}
                {m.count(videoIds.length)}
              </small>
            </span>
          );

          return (
            <li key={id} className={s.row}>
              {videoId ? (
                <label className={s.link}>
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={videoIds.includes(videoId)}
                    onChange={(event) =>
                      apply({
                        type: "membership",
                        id,
                        videoId,
                        checked: event.currentTarget.checked,
                      })
                    }
                  />
                  {info}
                </label>
              ) : editing?.id === id ? (
                <div className={s.editor}>
                  {editing.type === "rename" ? (
                    <form
                      className={s.form}
                      onSubmit={(event) => save(event, id)}
                    >
                      <input
                        autoFocus
                        aria-label={m.name}
                        name="name"
                        defaultValue={name}
                        autoComplete="off"
                        maxLength={40}
                        disabled={disabled}
                      />
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => edit()}
                      >
                        {m.cancel}
                      </button>
                      <button
                        type="submit"
                        className="primary"
                        disabled={disabled}
                      >
                        {m.save}
                      </button>
                    </form>
                  ) : (
                    <>
                      <p>{m.confirm(name)}</p>
                      <div className={s.confirm}>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => edit()}
                        >
                          {m.cancel}
                        </button>
                        <button
                          type="button"
                          className={`secondary ${s.danger}`}
                          disabled={disabled}
                          onClick={() => apply({ type: "delete", id })}
                        >
                          {m.delete}
                        </button>
                      </div>
                    </>
                  )}
                  {error && <p role="alert">{error}</p>}
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className={s.link}
                    aria-label={m.open(name)}
                    aria-current={activeId === id ? "true" : undefined}
                    onClick={() => onOpen(id)}
                  >
                    <span className={s.cover} aria-hidden="true">
                      <ListMusic size={22} />
                      {image && (
                        // Keep remote thumbnails on the provider, like the library grid.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={image}
                          src={image}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={(event) => {
                            event.currentTarget.hidden = true;
                          }}
                        />
                      )}
                    </span>
                    {info}
                    {!managing && (
                      <ChevronRight
                        className={s.arrow}
                        size={18}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  {managing && (
                    <>
                      <button
                        type="button"
                        className={s.icon}
                        aria-label={m.rename(name)}
                        title={m.rename(name)}
                        disabled={disabled}
                        onClick={() => edit({ id, type: "rename" })}
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={s.icon}
                        aria-label={m.remove(name)}
                        title={m.remove(name)}
                        disabled={disabled}
                        onClick={() => edit({ id, type: "delete" })}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
