import { useSyncExternalStore } from "react";

const pages = [
  "settings",
  "playlists",
  "authors",
  "index",
  "channelImport",
  "playlistImport",
  "add",
] as const;

export type Section =
  | "membership"
  | "workTags"
  | "share"
  | "edit"
  | (typeof pages)[number]
  | "work"
  | "author"
  | "playlist"
  | "saved"
  | "library"
  | "added"
  | "updates"
  | "manage"
  | "personal"
  | "private";
export function catalogLink(section: Section, id = "") {
  return "#/" + section + (id ? "/" + encodeURIComponent(id) : "");
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  window.addEventListener("catalog-navigation", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
    window.removeEventListener("catalog-navigation", notify);
  };
}

export function canManageCatalog(
  account: {
    ready: boolean;
    configured: boolean;
    recovery: boolean;
    user: { id: string } | null;
  },
  catalog: { loaded: boolean; admin: boolean; error: boolean },
) {
  // The catalog and authenticated profile are loaded together. Never enable
  // management from the first-page preview or a stale profile after an error.
  return Boolean(
    account.ready &&
    account.configured &&
    account.user?.id &&
    !account.recovery &&
    catalog.loaded &&
    !catalog.error &&
    catalog.admin === true,
  );
}

export function parseCatalogRoute(hash: string, admin: boolean) {
  const registration = /^#\/register(?:\/([a-f0-9]{24}))?$/i.exec(hash);
  if (registration)
    return {
      section: "settings" as const,
      id: "",
      inviteCode: registration[1]?.toUpperCase() ?? "",
    };
  if (hash === "#/manage" && admin)
    return { section: "manage" as const, id: "" };
  const page = pages.find((section) => hash === catalogLink(section));
  if (page) return { section: page, id: "" };
  const action = /^#\/(membership|workTags|share|edit)\/([^/]+)$/.exec(hash);
  const match =
    action ??
    /^#\/(work|author|playlist|saved|library|added|legacy|personal|private|updates)(?:\/([^/]+))?$/.exec(
      hash,
    );
  try {
    if (match)
      return {
        section: (match[1] === "legacy" ? "personal" : match[1]) as Section,
        id: decodeURIComponent(match[2] ?? ""),
      };
  } catch {
    // Malformed deep links and Auth redirects fall back to the library.
  }
  return { section: "library" as const, id: "" };
}

export function useCatalogRoute(admin: boolean) {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
  const previous = useSyncExternalStore(
    subscribe,
    () => window.history.state?.catalogFrom ?? "",
    () => "",
  );
  return {
    ...parseCatalogRoute(hash, admin),
    from: previous ? parseCatalogRoute(previous, admin) : null,
  };
}

// Only mark in-app navigation. A direct link needs a safe parent instead of
// history.back(), which could take the visitor off site.
export function openCatalogPage(section: Section, id: string, target: string) {
  if (window.location.hash !== target) {
    window.history.pushState(
      { catalogFrom: catalogLink(section, id) },
      "",
      target,
    );
    window.dispatchEvent(new Event("catalog-navigation"));
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

export function openAccountCallback() {
  window.history.replaceState(null, "", catalogLink("settings"));
  window.dispatchEvent(new Event("catalog-navigation"));
  window.scrollTo({ top: 0, behavior: "instant" });
}
