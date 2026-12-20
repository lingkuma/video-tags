"use client";

import { useRef, useState } from "react";
import {
  ChevronDown,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { z } from "zod";
import { getSupabase } from "@/lib/supabase/browser";
import { registrationMessages as m } from "@/messages/registration-zh-CN";
import s from "./registration-admin.module.css";

const inviteSchema = z.object({
  code: z.string().regex(/^[A-F0-9]{24}$/),
  max_uses: z.number().int().positive(),
  use_count: z.number().int().nonnegative(),
  enabled: z.boolean(),
  created_at: z.string(),
});
type Invite = z.infer<typeof inviteSchema>;
type Settings = { enabled: boolean; invites: Invite[] };
type Change =
  | { action: "status"; enabled: boolean }
  | { action: "create"; uses: number }
  | { action: "update"; code: string; uses?: number; enabled?: boolean };

function randomCode() {
  const values = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(values, (value) => value.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function InviteRow({
  row,
  busy,
  update,
}: {
  row: Invite;
  busy: boolean;
  update: (change: Change) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState("");
  const remaining = row.max_uses - row.use_count;

  async function copy(link: boolean) {
    const value = link
      ? window.location.origin + "/#/register/" + row.code
      : row.code;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(link ? m.linkCopied : m.codeCopied);
    } catch {
      setCopied("");
      window.prompt(m.manualCopy, value);
    }
  }

  return (
    <article className={s.invite}>
      <div className={s.row}>
        <code>{row.code}</code>
        <span className={row.enabled && remaining > 0 ? s.enabled : s.disabled}>
          {!row.enabled ? m.disabled : remaining ? m.enabled : m.exhausted}
        </span>
      </div>
      <p>{m.usage(row.use_count, row.max_uses, remaining)}</p>
      <p>{new Date(row.created_at).toLocaleString("zh-CN")}</p>
      <div className={s.actions}>
        <button onClick={() => void copy(false)}>
          <Copy aria-hidden="true" />
          {m.copyCode}
        </button>
        <button onClick={() => void copy(true)}>
          <Link2 aria-hidden="true" />
          {m.copyLink}
        </button>
        <button disabled={busy} onClick={() => setEditing(!editing)}>
          {editing ? m.cancel : m.changeUses}
        </button>
        <button
          disabled={busy}
          onClick={() =>
            update({ action: "update", code: row.code, enabled: !row.enabled })
          }
        >
          {row.enabled ? m.disable : m.enable}
        </button>
      </div>
      {copied && <p role="status">{copied}</p>}
      {editing && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const uses = Number(new FormData(event.currentTarget).get("uses"));
            update({ action: "update", code: row.code, uses });
            setEditing(false);
          }}
        >
          <label>
            {m.maxUses}
            <input
              type="number"
              inputMode="numeric"
              required
              name="uses"
              disabled={busy}
              min={Math.max(1, row.use_count)}
              max={10000}
              defaultValue={row.max_uses}
            />
          </label>
          <button className="primary" disabled={busy}>
            {m.save}
          </button>
        </form>
      )}
    </article>
  );
}

export function RegistrationAdmin() {
  const [settings, setSettings] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);

  async function refresh(change?: Change) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    let writing = !!change;
    try {
      const client = getSupabase();
      if (!client) throw new Error();
      if (change) {
        const request =
          change.action === "status"
            ? client.rpc("admin_registration_status", {
                p_enabled: change.enabled,
              })
            : change.action === "create"
              ? client.rpc("admin_create_invite", {
                  p_code: randomCode(),
                  p_max_uses: change.uses,
                })
              : client.rpc("admin_update_invite", {
                  p_code: change.code,
                  p_max_uses: change.uses ?? null,
                  p_enabled: change.enabled ?? null,
                });
        const { data, error } = await request
          .abortSignal(AbortSignal.timeout(15000))
          .retry(false);
        if (error) throw error;
        if (change.action !== "create" && data !== true) throw new Error();
        writing = false;
        setNotice(change.action === "create" ? m.created : m.updated);
      }
      const [status, result] = await Promise.all([
        client.rpc("registration_status"),
        client.rpc("admin_list_invites"),
      ]);
      if (status.error) throw status.error;
      if (result.error) throw result.error;
      setSettings({
        enabled: z.boolean().parse(status.data?.enabled),
        invites: z.array(inviteSchema).parse(result.data),
      });
    } catch (e) {
      setSettings(undefined);
      const code = (e as { code?: string })?.code;
      setError(
        code === "42501" || code === "PT403"
          ? m.noPermission
          : writing
            ? m.writeError
            : m.loadError,
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <details
      className={s.panel}
      onToggle={(event) => {
        if (event.currentTarget.open) void refresh();
      }}
    >
      <summary>
        <ShieldCheck aria-hidden="true" />
        {m.title}
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className={s.body} aria-busy={busy}>
        {settings && (
          <>
            <div className={s.row}>
              <strong>
                {settings.enabled ? m.registrationOpen : m.registrationClosed}
              </strong>
              <button
                disabled={busy}
                onClick={() =>
                  void refresh({ action: "status", enabled: !settings.enabled })
                }
              >
                {settings.enabled ? m.closeRegistration : m.openRegistration}
              </button>
            </div>
            <p>{m.statusHint}</p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const uses = Number(
                  new FormData(event.currentTarget).get("uses"),
                );
                void refresh({ action: "create", uses });
              }}
            >
              <label>
                {m.maxUses}
                <input
                  type="number"
                  inputMode="numeric"
                  name="uses"
                  required
                  min={1}
                  max={10000}
                  defaultValue={1}
                  disabled={busy}
                />
              </label>
              <button className="primary" disabled={busy}>
                <Plus aria-hidden="true" />
                {m.create}
              </button>
            </form>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {busy ? (
          <p role="status">{m.loading}</p>
        ) : (
          notice && <p role="status">{notice}</p>
        )}
        <div className={s.row}>
          <strong>{m.list}</strong>
          <button disabled={busy} onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" />
            {m.refresh}
          </button>
        </div>
        {settings?.invites.length === 0 && <p>{m.empty}</p>}
        {settings?.invites.map((row) => (
          <InviteRow key={row.code} row={row} busy={busy} update={refresh} />
        ))}
      </div>
    </details>
  );
}
