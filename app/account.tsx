import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { LogOut, Send, ShieldCheck, UserRound, X } from "lucide-react";
import { getSupabase } from "@/lib/supabase/browser";
import { authMessages as m } from "@/messages/auth-zh-CN";
import { uploaderMessages } from "@/messages/uploader";
import { uploadMessages as uploads } from "@/messages/external-uploads";
import { submitAccount, type Action } from "./account-form";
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
};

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
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activeRequest = useRef(false);
  const id = useId();
  const [entry, setEntry] = useState<Entry>("login");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [showUploads, setShowUploads] = useState<"settings" | "linked">();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const mode = recovery && user ? "reset" : user ? "logout" : entry;
  const bindingOpen = binding.token !== null && !recovery;
  const uploadOpen = mode === "logout" && (showUploads || bindingOpen);

  useEffect(() => {
    if (
      ready &&
      ((recovery && user) || bindingOpen) &&
      dialog.current &&
      !dialog.current.open
    ) {
      dialog.current.showModal();
    }
  }, [ready, recovery, user, bindingOpen]);

  function go(next: Entry) {
    setEntry(next);
    setNotice(undefined);
  }

  function show() {
    dialog.current?.showModal();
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
      if (result.notice) {
        dialog.current?.querySelector("form")?.reset();
        setNotice({ text: m[result.notice] });
      } else if (action !== "google" && !bindingOpen) {
        dialog.current?.close();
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

  const trigger = !ready
    ? m.checking
    : mode === "reset"
      ? m.title.reset
      : user
        ? m.account
        : m.login;
  return (
    <>
      <button
        type="button"
        className={s.trigger}
        aria-haspopup="dialog"
        aria-controls={id}
        disabled={!ready}
        onClick={show}
      >
        <UserRound size={17} aria-hidden="true" />
        <span>{trigger}</span>
      </button>

      <dialog
        id={id}
        ref={dialog}
        className={uploadOpen ? s.uploadDialog : s.dialog}
        aria-labelledby={`${id}-title`}
        onCancel={(event) => {
          if (activeRequest.current || pending) event.preventDefault();
        }}
        onClose={(event) => {
          event.currentTarget.querySelector("form")?.reset();
          go("login");
          setEmail("");
          setShowUploads(undefined);
          if (bindingOpen) binding.dismiss();
        }}
      >
        <div className="dialog-head">
          <h2 id={`${id}-title`}>
            {!configured
              ? m.account
              : bindingOpen
                ? uploads.bind
                : uploadOpen
                  ? uploads.title
                  : m.title[mode]}
          </h2>
          <button
            type="button"
            aria-label={m.close}
            disabled={pending}
            onClick={() => dialog.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {!configured ? (
          <p>{m.unconfigured}</p>
        ) : bindingOpen && !binding.token ? (
          <InvalidBinding />
        ) : uploadOpen && user ? (
          <ExternalUploads
            key={binding.token ?? "settings"}
            user={user}
            token={binding.token}
            busy={busy}
            pending={pending}
            setPending={setPending}
            justBound={showUploads === "linked"}
            onSwitch={() => void submit("logout")}
            onBound={() => {
              setShowUploads("linked");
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
            {user?.email && <p className={s.email}>{user.email}</p>}
            <button
              type="button"
              className={`primary ${s.full}`}
              disabled={pending}
              onClick={() => {
                setNotice(undefined);
                setShowUploads("settings");
              }}
            >
              <Send size={16} aria-hidden="true" />
              {uploads.title}
            </button>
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
            {bindingOpen && <p>{uploads.login}</p>}
            <form
              key={mode}
              method="post"
              noValidate
              onSubmit={handleForm}
              aria-busy={pending}
            >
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
      </dialog>
    </>
  );
}
