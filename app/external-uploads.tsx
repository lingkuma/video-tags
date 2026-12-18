import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  ArrowUpRight,
  Check,
  Copy,
  Globe2,
  KeyRound,
  LockKeyhole,
  Send,
} from "lucide-react";
import { getSupabase } from "@/lib/supabase/browser";
import {
  changeUploadSettings,
  loadUploadSettings,
  previewTelegramBinding,
  type BindingPreview,
  type UploadChange,
  type UploadSettings,
} from "@/lib/supabase/external-uploads";
import { uploadMessages as m } from "@/messages/external-uploads";
import s from "./external-uploads.module.css";

const endpoint = `${process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "")}/functions/v1/upload-video`;
const example = `POST ${endpoint}
Authorization: Bearer <API_KEY>
Content-Type: application/json

{
  "url": "https://youtu.be/jNQXAC9IVRw",
  "visibility": "private"
}`;

function time(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

function issue(error: unknown, fallback: string) {
  const message = (error as { message?: string })?.message;
  if (message && Object.hasOwn(m.error, message)) {
    return m.error[message as keyof typeof m.error];
  }
  return fallback;
}

function BotLink() {
  return (
    <a
      href="https://t.me/video_tags_bot?start=bind"
      target="_blank"
      rel="noreferrer"
    >
      {m.bot} <ArrowUpRight aria-hidden="true" />
    </a>
  );
}

export function InvalidBinding() {
  return (
    <>
      <p role="alert">{m.error.invalid_binding}</p>
      <BotLink />
    </>
  );
}

function Identity({ person }: { person: { id: string; name: string } }) {
  return (
    <div className={s.identity}>
      <strong>
        <bdi>{person.name}</bdi>
      </strong>
      <span>ID {person.id}</span>
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus(m.copied);
    } catch {
      setStatus(m.copyFailed);
    }
  }
  return (
    <button
      type="button"
      className="secondary"
      onClick={copy}
      aria-live="polite"
    >
      {status === m.copied ? (
        <Check aria-hidden="true" />
      ) : (
        <Copy aria-hidden="true" />
      )}
      {status || label}
    </button>
  );
}

type Props = {
  user: User;
  token: string | null;
  onBound: () => void;
  onSwitch: () => void;
  busy?: boolean;
  pending: boolean;
  justBound: boolean;
  setPending: (value: boolean) => void;
};

type Result =
  | { settings: UploadSettings }
  | { preview: BindingPreview }
  | { error: string };

export function ExternalUploads({
  user,
  token,
  onBound,
  onSwitch,
  busy,
  pending,
  setPending,
  justBound,
}: Props) {
  const [result, setResult] = useState<Result>();
  const [revision, setRevision] = useState(0);
  const [ask, setAsk] = useState<keyof typeof m.ask>();
  const [notice, setNotice] = useState<string>(justBound ? m.bound : "");
  const [secret, setSecret] = useState("");
  const writing = useRef(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const client = getSupabase();
        if (!client) throw new Error();
        const data = token
          ? { preview: await previewTelegramBinding(client, token) }
          : { settings: await loadUploadSettings(client) };
        if (active) setResult(data);
      } catch (error) {
        if (active) setResult({ error: issue(error, m.error.load) });
      }
    }
    const timer = window.setTimeout(load, 0);
    return () => {
      window.clearTimeout(timer);
      active = false;
    };
  }, [token, revision]);

  // A private-chat command can change the destination while the user is away.
  useEffect(() => {
    if (token || pending || ask || secret || !result || !("settings" in result))
      return;
    let active = true;
    async function sync() {
      try {
        const client = getSupabase();
        if (!client) return;
        const settings = await loadUploadSettings(client);
        if (active) {
          setNotice("");
          setResult({ settings });
        }
      } catch {
        if (active) setResult({ error: m.error.load });
      }
    }
    window.addEventListener("focus", sync);
    return () => {
      active = false;
      window.removeEventListener("focus", sync);
    };
  }, [token, pending, ask, secret, result]);

  function refresh() {
    setResult(undefined);
    setRevision((n) => n + 1);
  }

  async function change(command: UploadChange) {
    if (pending || writing.current) return;
    writing.current = true;
    setPending(true);
    setNotice("");
    setAsk(undefined);
    try {
      const client = getSupabase();
      if (!client) throw new Error();
      const data = await changeUploadSettings(client, user.id, command);
      if (command.action === "bind") {
        onBound();
        return;
      }
      if (data !== true) setSecret(data.key);
      if (command.action === "revoke") setNotice(m.revoked);
      if (command.action === "unlink") setNotice(m.unlinked);
      if (command.action === "visibility")
        setNotice(m.saved(m[command.visibility]));
      refresh();
    } catch (error) {
      setResult({ error: issue(error, m.error.write) });
    } finally {
      writing.current = false;
      setPending(false);
    }
  }

  const settings = result && "settings" in result && result.settings;
  const preview = result && "preview" in result && result.preview;
  const telegram = settings && settings.telegram;
  const key = settings && settings.apiKey;
  const disabled = pending || Boolean(ask);

  return (
    <div className={s.panel} aria-busy={pending}>
      {secret && (
        <div className={s.highlight}>
          <p role="status">{m.once}</p>
          <code className={s.secret}>{secret}</code>
          <div className={s.row}>
            <CopyButton value={secret} label={m.copy} />
            <button
              type="button"
              className="primary"
              onClick={() => setSecret("")}
            >
              {m.hide}
            </button>
          </div>
        </div>
      )}
      {(pending || notice) && (
        <p className={s.notice} role="status">
          {pending ? m.pending : notice}
        </p>
      )}
      {!result ? (
        <p role="status">{m.loading}</p>
      ) : "error" in result ? (
        <div className={s.section}>
          <p className={s.error} role="alert">
            {result.error}
          </p>
          <div className={s.row}>
            {result.error !== m.error.invalid_binding && (
              <button type="button" className="secondary" onClick={refresh}>
                {m.retry}
              </button>
            )}
            {token && <BotLink />}
          </div>
        </div>
      ) : preview && token ? (
        <div className={s.section}>
          <p>{m.check}</p>
          <dl className={s.pair}>
            <dt>{m.account}</dt>
            <dd>
              <bdi>{user.email}</bdi>
            </dd>
            <dt>Telegram</dt>
            <dd>
              <Identity person={preview} />
            </dd>
          </dl>
          <p>{m.effects}</p>
          <p>{m.expires(time(preview.expiresAt))}</p>
          <div className={s.row}>
            <button
              type="button"
              className="primary"
              disabled={disabled}
              onClick={() => change({ action: "bind", token })}
            >
              {m.confirm}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={disabled || busy}
              onClick={onSwitch}
            >
              {m.switch}
            </button>
          </div>
        </div>
      ) : settings ? (
        <>
          <section className={s.section}>
            <div className={s.row}>
              <h3>
                <Send size={16} aria-hidden="true" />
                Telegram
              </h3>
              {telegram && (
                <button
                  type="button"
                  className={s.danger}
                  disabled={disabled}
                  onClick={() => setAsk("unlink")}
                >
                  {m.unlink}
                </button>
              )}
            </div>
            {telegram ? (
              <>
                <Identity person={telegram} />
                <div className={s.row}>
                  <span>{m.visibility}</span>
                  <div
                    role="group"
                    aria-label={m.visibility}
                    className={s.options}
                  >
                    {(["public", "private"] as const).map((visibility) => (
                      <button
                        key={visibility}
                        type="button"
                        disabled={disabled}
                        aria-pressed={visibility === telegram.visibility}
                        onClick={() => {
                          if (visibility !== telegram.visibility)
                            void change({ action: "visibility", visibility });
                        }}
                      >
                        {visibility === "public" ? (
                          <Globe2 size={14} aria-hidden="true" />
                        ) : (
                          <LockKeyhole size={14} aria-hidden="true" />
                        )}
                        {m[visibility]}
                      </button>
                    ))}
                  </div>
                </div>
                <p>{m.caution}</p>
              </>
            ) : (
              <p>{m.intro}</p>
            )}
            <BotLink />
          </section>
          <section className={s.section}>
            <h3>
              <KeyRound size={16} aria-hidden="true" />
              {m.key}
            </h3>
            <p>{m.keyIntro}</p>
            {key && (
              <div>
                <code>{key.prefix}…</code>
                <p>
                  {m.created(time(key.createdAt))} ·{" "}
                  {key.lastUsedAt ? m.lastUsed(time(key.lastUsedAt)) : m.unused}
                </p>
              </div>
            )}
            {!secret && (
              <div className={s.row}>
                {key ? (
                  <>
                    <button
                      type="button"
                      className="secondary"
                      disabled={disabled}
                      onClick={() => setAsk("rotate")}
                    >
                      {m.rotate}
                    </button>
                    <button
                      type="button"
                      className={s.danger}
                      disabled={disabled}
                      onClick={() => setAsk("revoke")}
                    >
                      {m.revoke}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    disabled={disabled}
                    onClick={() => change({ action: "rotate" })}
                  >
                    {m.create}
                  </button>
                )}
              </div>
            )}
            <details>
              <summary>{m.example}</summary>
              <pre>{example}</pre>
              <p>{m.exampleHint}</p>
              <CopyButton value={endpoint} label={m.copyEndpoint} />
            </details>
          </section>
        </>
      ) : null}
      {ask && (
        <div className={s.confirm}>
          <p role="alert">{m.ask[ask]}</p>
          <div className={s.row}>
            <button
              type="button"
              className="secondary"
              onClick={() => setAsk(undefined)}
            >
              {m.cancel}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => change({ action: ask })}
            >
              {m.yes}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
