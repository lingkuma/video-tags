import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, UserRound, UsersRound, X } from "lucide-react";
import { uploaderMessages as m } from "@/messages/uploader";
import s from "./uploader-filter.module.css";

type Props = {
  names: string[];
  selected: string[];
  onChange: (names: string[]) => void;
  onMine?: () => void;
};

export function UploaderFilter({ names, selected, onChange, onMine }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  function show() {
    setDraft([...new Set(selected)]);
    setSearch("");
    setOpen(true);
  }

  function close() {
    dialog.current?.close();
  }

  const query = search.trim().toLowerCase();
  const matches = open
    ? [...new Set([...selected, ...names])].filter((name) =>
        name.toLowerCase().includes(query),
      )
    : [];
  const checked = new Set(draft);

  return (
    <>
      <button
        type="button"
        className={s.trigger}
        data-active={selected.length > 0}
        aria-haspopup="dialog"
        aria-label={
          selected.length
            ? `${m.title}，${m.selected(selected.length)}`
            : m.title
        }
        aria-controls={open ? id : undefined}
        onClick={show}
      >
        <UsersRound size={16} aria-hidden="true" />
        {m.trigger}
        {selected.length > 0 && <span>{selected.length}</span>}
      </button>

      {open &&
        createPortal(
          <dialog
            ref={dialog}
            id={id}
            className={s.panel}
            aria-labelledby={`${id}-title`}
            onClose={() => setOpen(false)}
          >
            <div className="dialog-head">
              <h2 id={`${id}-title`}>{m.title}</h2>
              <button type="button" aria-label={m.close} onClick={close}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <label className={s.search}>
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                autoComplete="off"
                aria-label={m.search}
                placeholder={m.search}
                value={search}
                maxLength={120}
                onChange={(event) => setSearch(event.currentTarget.value)}
              />
            </label>
            {onMine && (
              <button
                type="button"
                className={s.mine}
                onClick={() => {
                  close();
                  onMine();
                }}
              >
                <UserRound size={16} aria-hidden="true" />
                {m.mine}
              </button>
            )}
            <div className={s.list}>
              {matches.map((name) => (
                <label key={name}>
                  <input
                    type="checkbox"
                    checked={checked.has(name)}
                    onChange={(event) =>
                      setDraft(
                        event.currentTarget.checked
                          ? [...draft, name]
                          : draft.filter((item) => item !== name),
                      )
                    }
                  />
                  <bdi>{name}</bdi>
                </label>
              ))}
              {!matches.length && (
                <p role="status">{query ? m.noMatch : m.empty}</p>
              )}
            </div>
            <div className={s.actions}>
              <span role="status">{m.selected(draft.length)}</span>
              <button
                type="button"
                className="secondary"
                disabled={!draft.length}
                onClick={() => setDraft([])}
              >
                {m.clear}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  close();
                  onChange(draft);
                }}
              >
                {m.apply}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
