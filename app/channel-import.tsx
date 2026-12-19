import { useState, useEffect, useCallback, useRef } from "react";
import {
  ArrowUpRight,
  BellPlus,
  Check,
  CloudDownload,
  ListPlus,
  RefreshCw,
  Video,
} from "lucide-react";
import {
  parseChannel,
  parsePlaylist,
  startPlaylistImport,
  startImport,
  controlImport,
  listImports,
  isPending,
  type ChannelJob,
} from "@/lib/channel-import";
import type { ImportKind } from "@/lib/import-access";
import { SaveImportedPlaylist, type SaveProps } from "./save-imported-playlist";
import { getSupabase } from "@/lib/supabase/browser";
import { importMessages as m } from "@/messages/imports";
import { messages } from "@/messages/zh-CN";
import styles from "./channel-import.module.css";

export function AddMode({
  mode,
  editable,
  onChange,
}: {
  mode: "single" | ImportKind;
  editable: boolean;
  onChange: (mode: "single" | ImportKind) => void;
}) {
  return (
    <div className={styles.tabs}>
      {(["single", "channel", "playlist"] as const).map((tab) => {
        const Icon = {
          single: Video,
          channel: CloudDownload,
          playlist: ListPlus,
        }[tab];
        return (
          <button
            key={tab}
            disabled={tab === "single" && !editable}
            aria-pressed={mode === tab}
            onClick={() => {
              if (mode !== tab) onChange(tab);
            }}
          >
            <Icon size={16} />
            {m[tab]}
          </button>
        );
      })}
    </div>
  );
}

export function useImports(
  enabled: boolean,
  onProgress: (catalogChanged: boolean) => void,
) {
  const [jobs, setJobs] = useState<ChannelJob[]>([]);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const last = useRef<Map<string, ChannelJob> | null>(null);
  const invalidate = useCallback(() => {
    seq.current++;
  }, []);
  const reload = useCallback(async () => {
    if (!enabled) return;
    const client = getSupabase();
    if (!client) return;
    const token = ++seq.current;
    try {
      const rows = await listImports(client);
      if (token !== seq.current) return;
      const previous = last.current;
      if (previous) {
        const changed = rows.filter((job) => {
          const old = previous.get(job.id);
          return (
            job.added !== (old?.added ?? 0) ||
            (job.channel_id && job.channel_id !== old?.channel_id)
          );
        });
        if (changed.length) onProgress(changed.some((job) => !job.watch_only));
      }
      last.current = new Map(rows.map((job) => [job.id, job]));
      setFailed(false);
      setJobs(rows);
    } catch {
      if (token === seq.current) setFailed(true);
    }
  }, [enabled, onProgress]);
  const active = jobs.some(isPending);
  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      if (!document.hidden) void reload();
    };
    const timer = setTimeout(check, 0);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      invalidate();
    };
  }, [reload, invalidate, enabled]);
  useEffect(() => {
    if (!enabled || (!active && !failed)) return;
    const timer = setInterval(() => {
      if (!document.hidden) void reload();
    }, 15000);
    return () => clearInterval(timer);
  }, [active, failed, reload, enabled]);

  return {
    jobs: enabled ? jobs : [],
    failed: enabled && failed,
    reload,
    active: enabled ? jobs.filter(isPending) : [],
  };
}

export function QueueStatus({
  queue,
  onOpen,
}: {
  queue: ReturnType<typeof useImports>;
  onOpen: (kind: ImportKind) => void;
}) {
  const [job] = queue.active;
  if (!job) return null;
  return (
    <button
      onClick={() => onOpen(job.kind ?? "channel")}
      className={styles.banner}
    >
      {job.watch_only ? <BellPlus size={15} /> : <CloudDownload size={15} />}
      <span>{job.name || job.channel}</span>
      <strong>{queue.failed ? m.updating : m.state[job.status]}</strong>
      {!job.watch_only && (
        <span>
          {job.added + job.skipped}
          {job.total !== null ? " / " + job.total : ""}
        </span>
      )}
      {queue.active.length > 1 && <span>+{queue.active.length - 1}</span>}
      <ArrowUpRight size={15} />
    </button>
  );
}

type Props = {
  kind: ImportKind;
  refreshAccess: () => Promise<void>;
  saveProps: SaveProps;
  queue: ReturnType<typeof useImports>;
  following: Set<string>;
  onFollow: (id: string) => Promise<boolean>;
  onView: (name: string) => void;
};
export function ChannelImport({
  queue,
  onView,
  following,
  onFollow,
  kind,
  refreshAccess,
  saveProps,
}: Props) {
  const [input, setInput] = useState("");
  const [watchOnly, setWatchOnly] = useState(kind === "channel");
  const playlist = kind === "playlist";
  const playlistId = playlist ? parsePlaylist(input) : null;
  const source = playlist
    ? playlistId
      ? { platform: "youtube" as const, channel: playlistId }
      : null
    : parseChannel(input);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { failed, reload } = queue;
  const jobs = queue.jobs.filter((job) => (job.kind ?? "channel") === kind);
  async function submit(job?: ChannelJob) {
    if (busy) return;
    const client = getSupabase();
    if (!client) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if (job)
        await controlImport(
          client,
          job.id,
          isPending(job) ? "cancel" : "retry",
        );
      else {
        if (playlist) await startPlaylistImport(client, input);
        else {
          await startImport(client, input, watchOnly);
          setWatchOnly(true);
        }
        setInput("");
        setNotice(m.arrived);
      }
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "42501" || code === "PT403") await refreshAccess();
      setError(
        code === "PT429"
          ? m.limit
          : code === "22023"
            ? playlist
              ? m.invalidPlaylist
              : m.invalid
            : m.problem,
      );
    } finally {
      await reload();
      setBusy(false);
    }
  }
  return (
    <section className={styles.panel}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (source) void submit();
        }}
      >
        <label>
          {playlist ? m.playlistUrl : m.url}
          <input
            autoComplete="off"
            maxLength={2048}
            placeholder={playlist ? m.playlistExample : m.example}
            value={input}
            disabled={busy}
            onChange={(e) => {
              setInput(e.target.value);
              setError("");
              setNotice("");
            }}
          />
        </label>
        <p>
          {input.trim()
            ? source
              ? messages.platforms[source.platform] + " · " + source.channel
              : playlist
                ? m.invalidPlaylist
                : m.invalid
            : playlist
              ? m.playlistFormat
              : m.format}
        </p>
        {playlist ? (
          <p>{m.playlistHint}</p>
        ) : (
          <>
            <div className={styles.mode}>
              <button
                type="button"
                disabled={busy}
                aria-pressed={watchOnly}
                onClick={() => setWatchOnly(true)}
              >
                {m.watch}
              </button>
              <button
                type="button"
                disabled={busy}
                aria-pressed={!watchOnly}
                onClick={() => setWatchOnly(false)}
              >
                {m.all}
              </button>
            </div>
            <p>{watchOnly ? m.watchHint : m.hint}</p>
            {source?.platform === "bilibili" && <p>{m.bilibiliHint}</p>}
          </>
        )}
        <button className="primary" disabled={busy || !source}>
          {watchOnly ? <BellPlus /> : <CloudDownload />}
          {watchOnly ? m.watchConfirm : m.confirm}
        </button>
        <p>{watchOnly ? m.watchBg : m.bg}</p>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <div className={styles.row}>
        <strong>{m.jobs}</strong>
        <button
          aria-label={m.refresh}
          onClick={() => void reload()}
          disabled={busy}
        >
          <RefreshCw size={15} />
          {m.refresh}
        </button>
      </div>
      {failed && <p role="alert">{m.loadError}</p>}
      {jobs.map((job) => {
        const channel = job.channel_id;
        const tracked = channel && following.has(channel);
        const reason =
          playlist && job.error === "not_found"
            ? m.playlistMissing
            : job.error && Object.hasOwn(m.status, job.error)
              ? m.status[job.error as keyof typeof m.status]
              : m.later;
        return (
          <div className={styles.job} key={job.id}>
            <div className={styles.row}>
              <strong>{job.name || job.channel}</strong>
              <span>{m.state[job.status]}</span>
            </div>
            <p>
              {messages.platforms[job.platform]} ·{" "}
              {job.watch_only
                ? m.watch
                : m.summary(job.added, job.skipped, job.total)}
            </p>
            {!job.watch_only && !!job.total && (
              <progress
                aria-label={m.state[job.status]}
                max={job.total}
                value={Math.min(job.added + job.skipped, job.total)}
              />
            )}
            {job.error && <p>{reason}</p>}
            {job.status === "retry" && job.retry_at && (
              <p>
                {m.retryAt(
                  new Date(job.retry_at).toLocaleTimeString("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                )}
              </p>
            )}
            <div className={styles.actions}>
              {!playlist && channel && (
                <button
                  disabled={busy || !!tracked}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      if (!(await onFollow(channel))) setError(m.followError);
                    } catch {
                      setError(m.followError);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {tracked ? <Check size={14} /> : <BellPlus size={14} />}
                  {tracked ? m.following : m.follow}
                </button>
              )}
              {!playlist && job.name && !job.watch_only && (
                <button onClick={() => onView(job.name!)}>
                  {m.view}
                  <ArrowUpRight size={14} />
                </button>
              )}
              {job.status !== "completed" && (
                <button disabled={busy} onClick={() => void submit(job)}>
                  {isPending(job)
                    ? m.stop
                    : job.status === "failed"
                      ? m.retry
                      : m.resume}
                </button>
              )}
            </div>
            {playlist && job.status === "completed" && (
              <SaveImportedPlaylist {...saveProps} job={job} />
            )}
          </div>
        );
      })}
    </section>
  );
}
