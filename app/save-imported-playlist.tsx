import { useState } from "react";
import type { Library } from "@/lib/demo-library";
import {
  importedSnapshot,
  listPlaylistItems,
  type ChannelJob,
} from "@/lib/channel-import";
import { getSupabase } from "@/lib/supabase/browser";
import { importMessages as m } from "@/messages/imports";
import { playlistMessages as labels } from "@/messages/playlists";
import styles from "./channel-import.module.css";

export type SaveProps = {
  editable: boolean;
  personal: Library;
  view: Library;
  refreshCatalog: () => Promise<unknown>;
  onSave: (snapshot: Library, id: string) => void;
};

export function SaveImportedPlaylist({
  job,
  editable,
  personal,
  view,
  refreshCatalog,
  onSave,
}: SaveProps & { job: ChannelJob }) {
  const [ids, setIds] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function prepare() {
    const client = getSupabase();
    if (!client || busy) return;
    setBusy(true);
    setError("");
    try {
      const items = await listPlaylistItems(client, job.id);
      if (!items.length) return setError(m.emptyImport);
      if (items.length > 500) return setError(m.snapshotLimit);
      if (!(await refreshCatalog())) return setError(m.saveError);
      setIds(items);
    } catch {
      setError(m.saveError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {ids ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!editable) return;
            if (!crypto.randomUUID) return setError(labels.insecure);
            const name = String(
              new FormData(event.currentTarget).get("name") ?? "",
            );
            const id = crypto.randomUUID();
            const result = importedSnapshot(personal, view, id, name, ids);
            if ("error" in result && result.error)
              return setError({ ...labels, ...m }[result.error]);
            if ("library" in result && result.library)
              onSave(result.library, id);
          }}
        >
          <label>
            {labels.newName}
            <input
              name="name"
              disabled={!editable}
              maxLength={40}
              defaultValue={(job.name || job.channel).slice(0, 40)}
            />
          </label>
          <div className={styles.actions}>
            <button disabled={!editable} type="submit">
              {labels.save} · {labels.count(ids.length)}
            </button>
            <button
              type="button"
              onClick={() => {
                setIds(undefined);
                setError("");
              }}
            >
              {labels.cancel}
            </button>
          </div>
        </form>
      ) : (
        <div className={styles.actions}>
          <button disabled={busy || !editable} onClick={() => void prepare()}>
            {m.saveList}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
