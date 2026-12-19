import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  initialLibrary,
  librarySchema,
  type Library,
} from "@/lib/demo-library";
import { configured, getSupabase } from "@/lib/supabase/browser";
import {
  LibraryConflictError,
  loadLibrary,
  saveLibrary,
} from "@/lib/supabase/library";

const STORAGE_KEY = "shiying.library.v1";
const emptyLibrary: Library = { videos: [], savedIds: [] };
const sameLibrary = (a: Library, b: Library) =>
  JSON.stringify(a) === JSON.stringify(b);

type Cloud = {
  owner: string;
  library: Library;
  revision: number;
  status: "ready" | "saving" | "saveError" | "conflict";
};

export function useAccountLibrary() {
  const [guest, setGuest] = useState({
    library: initialLibrary,
    status: "loading" as "loading" | "persistent" | "temporary",
  });
  const [ready, setReady] = useState(!configured);
  const [user, setUser] = useState<User | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [callbackError, setCallbackError] = useState(false);
  const [authUnavailable, setAuthUnavailable] = useState(false);
  const [cloud, setCloud] = useState<Cloud | null>(null);
  const [failedOwner, setFailedOwner] = useState<string>();
  const [reload, setReload] = useState(0);
  const activeOwner = useRef<string | null>(null);
  const writing = useRef(false);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        setGuest({
          library: raw ? librarySchema.parse(JSON.parse(raw)) : initialLibrary,
          status: "persistent",
        });
      } catch {
        setGuest({ library: initialLibrary, status: "temporary" });
      }
    });
  }, []);

  useEffect(() => {
    if (!configured) return;
    const url = new URL(window.location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    if (
      url.searchParams.has("error") ||
      url.searchParams.has("error_code") ||
      hash.has("error") ||
      hash.has("error_code")
    ) {
      queueMicrotask(() => setCallbackError(true));
      for (const key of ["error", "error_code", "error_description"]) {
        url.searchParams.delete(key);
      }
      url.hash = "";
      window.history.replaceState(window.history.state, "", url);
    }

    let client;
    try {
      client = getSupabase();
    } catch {
      queueMicrotask(() => {
        setAuthUnavailable(true);
        setReady(true);
      });
      return;
    }
    if (!client) return;
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      const next = session?.user ?? null;
      const nextOwner = next?.id ?? null;
      if (activeOwner.current !== nextOwner) {
        activeOwner.current = nextOwner;
        setCloud(null);
        setFailedOwner(undefined);
      }
      setUser(next);
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      if (event === "SIGNED_OUT") setRecovery(false);
      setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  const owner = user?.id;
  useEffect(() => {
    if (!owner) return;
    const client = getSupabase();
    if (!client) return;
    const accountId = owner;
    let canceled = false;
    void loadLibrary(client, accountId).then(
      (saved) => {
        if (canceled || activeOwner.current !== accountId) return;
        setCloud({
          owner: accountId,
          library: saved?.library ?? initialLibrary,
          revision: saved?.revision ?? 0,
          status: "ready",
        });
      },
      () => {
        if (!canceled && activeOwner.current === accountId)
          setFailedOwner(accountId);
      },
    );
    return () => {
      canceled = true;
    };
  }, [owner, reload]);

  // A Telegram/API upload can advance the cloud revision while this tab is
  // away. Refresh only untouched state. An editor or pending write keeps its
  // original revision so the existing conflict checks still protect it.
  useEffect(() => {
    if (!owner || cloud?.owner !== owner || cloud.status !== "ready") return;
    const client = getSupabase();
    if (!client) return;
    let active = true;
    let reading = false;
    const canRefresh = () =>
      active &&
      !document.hidden &&
      !writing.current &&
      !document.querySelector('dialog[open][aria-labelledby="panel-title"]');
    const refresh = async () => {
      if (reading || !canRefresh()) return;
      reading = true;
      try {
        const saved = await loadLibrary(client, owner, cloud.revision);
        if (saved && saved.revision > cloud.revision && canRefresh())
          setCloud((current) =>
            current === cloud ? { ...cloud, ...saved } : current,
          );
      } catch {
        // Keep the last good snapshot and try again on the next return.
      } finally {
        reading = false;
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [owner, cloud]);

  const current = cloud?.owner === owner ? cloud : null;
  const cloudStatus: Cloud["status"] | "loadError" | "loading" | null = owner
    ? (current?.status ?? (failedOwner === owner ? "loadError" : "loading"))
    : null;
  const editable =
    ready &&
    !recovery &&
    (owner ? cloudStatus === "ready" : guest.status !== "loading");

  function reloadCloud() {
    if (writing.current) return;
    setFailedOwner(undefined);
    setCloud(null);
    setReload((i) => i + 1);
  }

  async function write(next: Library, base: Cloud, retry = false) {
    if (writing.current || activeOwner.current !== base.owner) return;
    const client = getSupabase();
    if (!client) return;
    writing.current = true;
    const draft: Cloud = { ...base, library: next, status: "saving" };
    setCloud(draft);
    try {
      let revision: number;
      if (retry) {
        const latest = await loadLibrary(client, base.owner);
        if (activeOwner.current !== base.owner) return;
        // A timed-out request may have actually committed.
        if (latest && sameLibrary(latest.library, next)) {
          revision = latest.revision;
        } else if ((latest?.revision ?? 0) !== base.revision) {
          throw new LibraryConflictError();
        } else {
          revision = await saveLibrary(client, base.owner, next, base.revision);
        }
      } else {
        revision = await saveLibrary(client, base.owner, next, base.revision);
      }
      if (activeOwner.current !== base.owner) return false;
      setCloud({ ...draft, revision, status: "ready" });
      return true;
    } catch (error) {
      if (activeOwner.current === base.owner)
        setCloud({
          ...draft,
          status:
            error instanceof LibraryConflictError ? "conflict" : "saveError",
        });
    } finally {
      writing.current = false;
    }
  }

  function update(next: Library) {
    if (!editable || (owner ?? null) !== activeOwner.current) return;
    const validated = librarySchema.parse(next);
    if (owner && current) {
      return write(validated, current);
    } else {
      let status = guest.status;
      try {
        if (status !== "temporary")
          localStorage.setItem(STORAGE_KEY, JSON.stringify(validated));
      } catch {
        status = "temporary";
      }
      setGuest({ library: validated, status });
      return true;
    }
  }

  const canImport = Boolean(
    owner &&
    editable &&
    current?.revision === 0 &&
    guest.status !== "loading" &&
    !sameLibrary(guest.library, initialLibrary),
  );

  return {
    data: owner ? (current?.library ?? emptyLibrary) : guest.library,
    storageStatus: guest.status,
    cloudStatus,
    user,
    ready,
    configured: configured && !authUnavailable,
    recovery,
    callbackError,
    finishRecovery: () => setRecovery(false),
    update,
    editable,
    reloadCloud,
    retrySave: () => {
      if (current?.status === "saveError")
        void write(current.library, current, true);
    },
    busy:
      cloudStatus === "saving" ||
      cloudStatus === "saveError" ||
      cloudStatus === "conflict",
    canImport,
    importGuest: () => {
      if (canImport) update(guest.library);
    },
  } as const;
}
