import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/browser";
import {
  loadCatalog,
  getCatalogProfile,
  type CatalogItem,
} from "@/lib/supabase/catalog";
import { demoVideos } from "@/lib/demo-library";

export function useCatalog(
  ready: boolean,
  configured: boolean,
  owner?: string,
) {
  const [catalog, setCatalog] = useState<{
    items: CatalogItem[];
    admin: boolean;
    nickname: string;
  }>();
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!ready) return;
    const token = ++generation.current;
    try {
      const client = configured ? getSupabase() : null;
      const [items, profile] = await Promise.all([
        client
          ? loadCatalog(client)
          : demoVideos.map((video) => ({ video, mine: false, uploader: null })),
        client && owner
          ? getCatalogProfile(client)
          : { admin: false, nickname: "" },
      ]);
      if (token !== generation.current) return;
      setCatalog({ items, ...profile });
      setError(false);
      return items;
    } catch {
      if (token === generation.current) setError(true);
    }
  }, [ready, configured, owner]);
  useEffect(() => {
    const onFocus = () => void refresh();
    const timer = setTimeout(onFocus, 0);
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  return {
    items: catalog?.items ?? [],
    admin: catalog?.admin ?? false,
    nickname: catalog?.nickname,
    loaded: !!catalog,
    error,
    refresh,
  };
}
