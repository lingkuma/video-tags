import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { User } from "@supabase/supabase-js";
import { KeyRound, LogOut, Send, ShieldCheck, UserRound } from "lucide-react";
import { getSupabase } from "@/lib/supabase/browser";
import { authMessages as m } from "@/messages/auth-zh-CN";
import { uploaderMessages } from "@/messages/uploader";
import { uploadMessages as uploads } from "@/messages/external-uploads";
import { registrationStatus, submitAccount, type Action } from "./account-form";
import { ExternalUploads, InvalidBinding } from "./external-uploads";
import {
  rememberTelegramRedirect,
  type useTelegramBinding,
} from "./telegram-route";
import s from "./account.module.css";

const googleEnabled = process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true";
const submitLabels = {
  login: m.login,
  signup: m.signup,
  forgot: m.send,
  reset: m.update,
};

type Entry = "login" | "signup" | "forgot";
const sections = [
  ["account", m.account, UserRound],
  ["telegram", uploads.telegram, Send],
  ["api", uploads.api, KeyRound],
] as const;
type Section = (typeof sections)[number][0];

type Props = {
  binding: ReturnType<typeof useTelegramBinding>;
  user: User | null;
  ready: boolean;
  configured: boolean;
  recovery: boolean;
  onRecovered: () => void;
  busy?: boolean;
  nickname?: string;
  admin?: boolean;
  inviteCode?: string;
};

function RegistrationGate({
  signup,
  children,
}: {
  signup: boolean;
  children: ReactNode;
}) {
  const [status, setStatus] =
    useState<Awaited<ReturnType<typeof registrationStatus>>>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!signup) return;
    let active = true;
    void registrationStatus(getSupabase()).then((result) => {
      if (active) setStatus(result);
    });
    return () => {
      active = false;
    };
  }, [signup, attempt]);

  if (!signup || status === "enabled") return children;
  if (!status) return <p role="status">{m.checking}</p>;
  return (
    <>
      <p role={status === "paused" ? "status" : "alert"}>
        {status === "paused" ? m.registrationPaused : m.registrationUnavailable}
      </p>
      <button
        type="button"
        className={`secondary ${s.full}`}
        onClick={() => {
          setStatus(undefined);
          setAttempt((n) => n + 1);
        }}
      >
        {m.retry}
      </button>
    </>
  );
}

export function Account({
  binding,
  user,
  ready,
  configured,
  recovery,
  onRecovered,
  busy,
  nickname,
  admin,
  inviteCode,
}: Props) {
  const form = useRef<HTMLFormElement>(null);
  const activeRequest = useRef(false);
  const id = useId();
  const [entry, setEntry] = useState<Entry>(
    inviteCode === undefined ? "login" : "signup",
  );
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [selected, setSelected] = useState<Section>("account");
  const [justBound, setJustBound] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const mode = recovery && user ? "reset" : user ? "logout" : entry;
  const bindingOpen = binding.token !== null && !recovery;
  const section = recovery ? "account" : bindingOpen ? "telegram" : selected;

  function go(next: Entry) {
    setEntry(next);
    setNotice(undefined);
  }

  function select(next: Section) {
    if (bindingOpen) binding.dismiss();
    setSelected(next);
    setJustBound(false);
    go("login");
  }

  async function submit(action: Action, fields = new FormData()) {
    if (!ready || activeRequest.current || (action === "logout" && busy))
      return;
    setNotice(undefined);
    const client = getSupabase();
    if (!client) {
      setNotice({ text: m.unconfigured, error: true });
      return;
    }

    activeRequest.current = true;
    setPending(true);
    try {
      if (action === "google" && bindingOpen)
        rememberTelegramRedirect(binding.token, window);
      const result = await submitAccount(
        client.auth,
        action,
        fields,
        `${window.location.origin}/`,
      );
      if (result.error) {
        if (action === "google") rememberTelegramRedirect(null, window);
        setNotice({ text: m[result.error], error: true });
        return;
      }
      if (action === "reset" || (recovery && action === "logout"))
        onRecovered();
      if (action === "signup") setEntry("login");
      if (result.notice) {
        form.current?.reset();
        setNotice({ text: m[result.notice] });
      }
    } finally {
      activeRequest.current = false;
      setPending(false);
    }
  }

  function handleForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode !== "logout") void submit(mode, new FormData(event.currentTarget));
  }

  return (
    <section className={s.account} aria-label={m.account}>
      {bindingOpen ? (
        <div className={s.binding}>
          <h2>{uploads.bind}</h2>
          <button
            type="button"
            disabled={pending}
            onClick={() => select("telegram")}
          >
            {uploads.cancel}
          </button>
        </div>
      ) : (
        !recovery && (
          <div className={s.sections} role="group" aria-label={m.account}>
            {sections.map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                aria-pressed={section === key}
                disabled={pending || !ready}
                onClick={() => {
                  if (section !== key) select(key);
                }}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        )
      )}
      <div className={s.content}>
        {!ready ? (
          <p role="status">{m.checking}</p>
        ) : !configured ? (
          <p>{m.unconfigured}</p>
        ) : bindingOpen && !binding.token ? (
          <InvalidBinding />
        ) : section !== "account" && user ? (
          <ExternalUploads
            key={binding.token ?? section}
            section={section}
            user={user}
            token={binding.token}
            busy={busy}
            pending={pending}
            setPending={setPending}
            justBound={justBound}
            onSwitch={() => void submit("logout")}
            onBound={() => {
              setSelected("telegram");
              setJustBound(true);
              setNotice(undefined);
              binding.dismiss();
            }}
          />
        ) : mode === "logout" ? (
          <>
            {(nickname || admin) && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {nickname && (
                  <strong className="text-base [overflow-wrap:anywhere]">
                    <span className="sr-only">{uploaderMessages.nickname}</span>
                    <bdi>{nickname}</bdi>
                  </strong>
                )}
                {admin && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[var(--soft-accent)] px-2 py-1 text-xs font-semibold text-[#8a4029]">
                    <ShieldCheck size={14} aria-hidden="true" />
                    {uploaderMessages.admin}
                  </span>
                )}
              </div>
            )}
            {user?.email && <p>{user.email}</p>}
            <button
              type="button"
              className={`secondary ${s.full}`}
              disabled={pending || busy}
              onClick={() => void submit("logout")}
            >
              <LogOut size={16} aria-hidden="true" />
              {pending ? m.progress : m.logout}
            </button>
            {busy && (
              <p className={s.syncing} role="status">
                {m.syncing}
              </p>
            )}
          </>
        ) : (
          <>
            <h2>{m.title[mode]}</h2>
            {bindingOpen ? (
              <p>{uploads.login}</p>
            ) : (
              section !== "account" && <p>{uploads.signIn[section]}</p>
            )}
            <RegistrationGate key={mode} signup={mode === "signup"}>
              <form
                ref={form}
                method="post"
                noValidate
                onSubmit={handleForm}
                aria-busy={pending}
              >
                {mode === "signup" && (
                  <label>
                    {m.inviteCode}
                    <input
                      type="text"
                      name="invite_code"
                      defaultValue={inviteCode}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      maxLength={64}
                      placeholder={m.invitePlaceholder}
                      required
                      disabled={pending}
                    />
                  </label>
                )}
                {mode !== "reset" && (
                  <label>
                    {m.email}
                    <input
                      type="email"
                      name="email"
                      autoComplete={mode === "login" ? "username" : "email"}
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={254}
                      required
                      value={email}
                      disabled={pending}
                      onChange={(event) => setEmail(event.currentTarget.value)}
                    />
                  </label>
                )}
                {mode !== "forgot" && (
                  <label>
                    {mode === "reset" ? m.newPassword : m.password}
                    <input
                      type="password"
                      name="password"
                      autoComplete={
                        mode === "login" ? "current-password" : "new-password"
                      }
                      aria-describedby={
                        mode !== "login" ? `${id}-hint` : undefined
                      }
                      minLength={mode !== "login" ? 8 : undefined}
                      required
                      disabled={pending}
                    />
                    {mode !== "login" && (
                      <small id={`${id}-hint`}>{m.hint}</small>
                    )}
                  </label>
                )}
                <button type="submit" className="primary" disabled={pending}>
                  {pending ? m.progress : submitLabels[mode]}
                </button>
              </form>
            </RegistrationGate>

            {googleEnabled && mode === "login" && (
              <button
                type="button"
                className={`secondary ${s.full} ${s.google}`}
                disabled={pending}
                onClick={() => void submit("google")}
              >
                {m.google}
              </button>
            )}

            <div className={s.links}>
              {mode === "login" ? (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => go("signup")}
                  >
                    {m.toSignup}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => go("forgot")}
                  >
                    {m.forgot}
                  </button>
                </>
              ) : mode === "reset" ? (
                <button
                  type="button"
                  disabled={pending || busy}
                  onClick={() => void submit("logout")}
                >
                  {m.logout}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => go("login")}
                >
                  {m.toLogin}
                </button>
              )}
            </div>
          </>
        )}

        {notice && (
          <p
            className={`${s.notice} ${notice.error ? s.error : ""}`}
            role={notice.error ? "alert" : "status"}
          >
            {notice.text}
          </p>
        )}
      </div>
    </section>
  );
}
