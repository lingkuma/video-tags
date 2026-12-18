import { useState, useEffect, useCallback, useRef } from "react";
import {
  ArrowUpRight,
  BellPlus,
  Check,
  CloudDownload,
  RefreshCw,
  Video,
} from "lucide-react";
import {
  parseChannel,
  startImport,
  controlImport,
  listImports,
  isPending,
  type ChannelJob,
} from "@/lib/channel-import";
import { getSupabase } from "@/lib/supabase/browser";
import { importMessages as m } from "@/messages/imports";
import { messages } from "@/messages/zh-CN";
import styles from "./channel-import.module.css";

export function AddMode({
  bulk,
  onChange,
}: {
  bulk: boolean;
  onChange: () => void;
}) {
  return (
    <div className={styles.tabs}>
      <button aria-pressed={!bulk} onClick={bulk ? onChange : undefined}>
        <Video size={16} />
        {m.single}
      </button>
      <button aria-pressed={bulk} onClick={bulk ? undefined : onChange}>
        <CloudDownload size={16} />
        {m.title}
      </button>
    </div>
  );
}

export function useImports(signedIn: boolean, onProgress: () => void) {
  const [jobs, setJobs] = useState<ChannelJob[]>([]);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const last = useRef<string | null>(null);
  const invalidate = useCallback(() => {
    seq.current++;
  }, []);
  const reload = useCallback(async () => {
    if (!signedIn) return;
    const client = getSupabase();
    if (!client) return;
    const token = ++seq.current;
    try {
      const rows = await listImports(client);
      if (token !== seq.current) return;
      const key = rows
        .map((j) => [j.id, j.added, j.channel_id].join("/"))
        .join(",");
      if (
        last.current !== null &&
        last.current !== key &&
        rows.some((j) => j.channel_id)
      )
        onProgress();
      last.current = key;
      setFailed(false);
      setJobs(rows);
    } catch {
      if (token === seq.current) setFailed(true);
    }
  }, [signedIn, onProgress]);
  const active = jobs.some(isPending);
  useEffect(() => {
    if (!signedIn) return;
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
  }, [reload, invalidate, signedIn]);
  useEffect(() => {
    if (!signedIn || (!active && !failed)) return;
    const timer = setInterval(() => {
      if (!document.hidden) void reload();
    }, 15000);
    return () => clearInterval(timer);
  }, [active, failed, reload, signedIn]);

  return { jobs, failed, reload, active: jobs.filter(isPending) };
}

export function QueueStatus({
  queue,
  onOpen,
}: {
  queue: ReturnType<typeof useImports>;
  onOpen: () => void;
}) {
  const [job] = queue.active;
  if (!job) return null;
  return (
    <button onClick={onOpen} className={styles.banner}>
      <CloudDownload size={15} />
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
  signedIn: boolean;
  signIn: () => void;
  queue: ReturnType<typeof useImports>;
  following: Set<string>;
  onFollow: (id: string) => Promise<boolean>;
  onView: (name: string) => void;
};
export function ChannelImport({
  signedIn,
  signIn,
  queue,
  onView,
  following,
  onFollow,
}: Props) {
  const [input, setInput] = useState("");
  const [watchOnly, setWatchOnly] = useState(false);
  const source = parseChannel(input);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { jobs, failed, reload } = queue;
  async function submit(job?: ChannelJob) {
    if (busy) return;
    if (!signedIn) return signIn();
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
        await startImport(client, input, watchOnly);
        setInput("");
        setNotice(m.arrived);
      }
    } catch (e) {
      const code = (e as { code?: string })?.code;
      setError(
        code === "PT429" ? m.limit : code === "22023" ? m.invalid : m.problem,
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
          {m.url}
          <input
            autoComplete="off"
            maxLength={2048}
            placeholder={m.example}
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
              : m.invalid
            : m.format}
        </p>
        <div className={styles.mode}>
          <button
            type="button"
            disabled={busy}
            aria-pressed={!watchOnly}
            onClick={() => setWatchOnly(false)}
          >
            {m.all}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={watchOnly}
            onClick={() => setWatchOnly(true)}
          >
            {m.watch}
          </button>
        </div>
        <p>{watchOnly ? m.watchHint : m.hint}</p>
        {source?.platform === "bilibili" && <p>{m.bilibiliHint}</p>}
        {signedIn ? (
          <button className="primary" disabled={busy || !source}>
            <CloudDownload />
            {watchOnly ? m.watchConfirm : m.confirm}
          </button>
        ) : (
          <button type="button" className="primary" onClick={signIn}>
            {watchOnly ? m.loginWatch : m.login}
          </button>
        )}
        <p>{watchOnly ? m.watchBg : m.bg}</p>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {signedIn && (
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
      )}
      {failed && <p role="alert">{m.loadError}</p>}
      {jobs.map((job) => {
        const channel = job.channel_id;
        const tracked = channel && following.has(channel);
        const reason =
          job.error && Object.hasOwn(m.status, job.error)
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
              {channel && (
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
              {job.name && !job.watch_only && (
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
          </div>
        );
      })}
    </section>
  );
}
