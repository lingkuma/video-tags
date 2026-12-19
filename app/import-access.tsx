import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { LockKeyhole, RefreshCw } from "lucide-react";
import { getSupabase } from "@/lib/supabase/browser";
import {
  listImportAccess,
  ownRequest,
  requestImportAccess,
  reviewImportAccess,
  type AccessRequest,
} from "@/lib/import-access";
import { ChannelImport } from "./channel-import";
import { importMessages as m } from "@/messages/imports";
import styles from "./channel-import.module.css";

type Props = Omit<ComponentProps<typeof ChannelImport>, "refreshAccess"> & {
  owner?: string;
  admin: boolean;
  signIn: () => void;
};

export function ImportAccess({ owner, kind, admin, signIn, ...props }: Props) {
  const [rows, setRows] = useState<AccessRequest[]>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!owner) return;
    const token = ++seq.current;
    try {
      const client = getSupabase();
      if (!client) throw new Error("Unavailable");
      const result = await listImportAccess(client);
      if (token !== seq.current) return;
      setRows(result);
      setFailed(false);
    } catch {
      if (token !== seq.current) return;
      setRows(undefined);
      setFailed(true);
    }
  }, [owner]);
  const request = owner && rows ? ownRequest(rows, owner, kind) : undefined;
  const pending = request?.status === "pending";
  useEffect(() => {
    if (!owner) return;
    const check = () => {
      if (!document.hidden) void reload();
    };
    const start = setTimeout(check, 0);
    const timer = pending ? setInterval(check, 30000) : undefined;
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(start);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [owner, reload, pending]);

  async function change(
    row?: AccessRequest,
    status?: Exclude<AccessRequest["status"], "pending">,
  ) {
    const client = getSupabase();
    if (busy || !client) return;
    if (
      row &&
      status === "revoked" &&
      !window.confirm(
        m.confirmRevoke(row.display_name || row.user_id, m[row.kind]),
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      if (row && status) await reviewImportAccess(client, row, status);
      else await requestImportAccess(client, kind);
    } catch (e) {
      setError(
        (e as { code?: string })?.code === "PT409" ? m.conflict : m.changeError,
      );
    } finally {
      await reload();
      setBusy(false);
    }
  }

  const refresh = (
    <button
      disabled={busy}
      onClick={() => {
        setError("");
        void reload();
      }}
    >
      <RefreshCw size={14} />
      {m.refreshAccess}
    </button>
  );
  const feedback = (
    <>
      {failed ? (
        <p role="alert">{m.accessError}</p>
      ) : (
        owner && !rows && <p role="status">{m.loading}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
  if (!admin && request?.status !== "approved")
    return (
      <section className={styles.panel}>
        <div className={styles.gate}>
          <strong>
            <LockKeyhole size={16} />
            {m[kind]}
          </strong>
          <p>{kind === "playlist" ? m.playlistHint : m.channelAbout}</p>
          <p>{m.accessHint}</p>
          {feedback}
          {request && <p role="status">{m.accessState[request.status]}</p>}
          {!owner ? (
            <button className="primary" onClick={signIn}>
              {m.login}
            </button>
          ) : (
            rows &&
            !pending && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => void change()}
              >
                {request ? m.again : m.apply(m[kind])}
              </button>
            )
          )}
        </div>
        {owner && <div className={styles.actions}>{refresh}</div>}
      </section>
    );

  const waiting = rows?.filter((row) => row.status === "pending") ?? [];
  const approved = rows?.filter((row) => row.status === "approved") ?? [];
  return (
    <>
      {admin && (
        <details className={styles.review}>
          <summary>
            {m.review} · {m.pendingCount(waiting.length)}
          </summary>
          <div className={styles.actions}>{refresh}</div>
          {feedback}
          {rows && !waiting.length && !approved.length && <p>{m.empty}</p>}
          {[...waiting, ...approved].map((row) => (
            <div key={row.user_id + row.kind} className={styles.job}>
              <div className={styles.row}>
                <strong>{row.display_name || m.anonymous}</strong>
                <span>{m[row.kind]}</span>
              </div>
              <p>{row.user_id}</p>
              <p>
                {m.accessState[row.status]} ·{" "}
                {new Date(row.requested_at).toLocaleString("zh-CN")}
              </p>
              <div className={styles.actions}>
                {row.status === "pending" ? (
                  <>
                    <button
                      disabled={busy}
                      onClick={() => void change(row, "approved")}
                    >
                      {m.approve}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => void change(row, "rejected")}
                    >
                      {m.reject}
                    </button>
                  </>
                ) : (
                  <button
                    disabled={busy}
                    onClick={() => void change(row, "revoked")}
                  >
                    {m.revoke}
                  </button>
                )}
              </div>
            </div>
          ))}
        </details>
      )}
      <ChannelImport {...props} kind={kind} refreshAccess={reload} />
    </>
  );
}
