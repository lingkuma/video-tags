import { useEffect, useState } from "react";
import { bindingToken } from "../lib/supabase/external-uploads.ts";

const redirectKey = "shiying.telegram.redirect";

// Email sign-in keeps the request in memory. Only an OAuth round trip needs
// same-tab storage. Never pass the binding credential in an auth redirect URL.
export function rememberTelegramRedirect(
  token: string | null,
  browser: Window,
) {
  try {
    if (token && bindingToken.safeParse(token).success) {
      browser.sessionStorage.setItem(
        redirectKey,
        JSON.stringify({
          token,
          expires: Date.now() + 10 * 60_000,
        }),
      );
    } else {
      browser.sessionStorage.removeItem(redirectKey);
    }
  } catch {
    // Browsers that block storage can still use email sign-in.
  }
}

// null means no request. An empty string shows the expired-link recovery UI.
export function takeTelegramLink(browser: Window): string | null {
  const url = new URL(browser.location.href);
  if (/^#\/telegram(?:\/|$)/.test(url.hash)) {
    const token = bindingToken.safeParse(url.hash.slice("#/telegram/".length));
    url.hash = "";
    browser.history.replaceState(browser.history.state, "", url);
    rememberTelegramRedirect(null, browser);
    return token.success ? token.data : "";
  }
  try {
    const raw = browser.sessionStorage.getItem(redirectKey);
    if (!raw) return null;
    browser.sessionStorage.removeItem(redirectKey);
    const { token, expires } = JSON.parse(raw);
    return typeof expires === "number" && expires > Date.now()
      ? bindingToken.parse(token)
      : "";
  } catch {
    return null;
  }
}

// The account subtree remounts when signing in or switching users.
export function useTelegramBinding() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    function consume() {
      const next = takeTelegramLink(window);
      if (next !== null) queueMicrotask(() => setToken(next));
    }
    consume();
    window.addEventListener("hashchange", consume);
    return () => window.removeEventListener("hashchange", consume);
  }, []);
  return {
    token,
    dismiss: () => {
      rememberTelegramRedirect(null, window);
      setToken((current) => (current === token ? null : current));
    },
  };
}
