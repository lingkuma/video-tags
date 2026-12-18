import { useSyncExternalStore } from "react";

type Section =
  | "work"
  | "author"
  | "playlist"
  | "saved"
  | "library"
  | "added"
  | "updates"
  | "personal"
  | "private";
export function catalogLink(section: Section, id = "") {
  return "#/" + section + (id ? "/" + encodeURIComponent(id) : "");
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function useCatalogRoute() {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
  const match =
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
