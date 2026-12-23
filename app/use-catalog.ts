import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/browser";
import {
  loadCatalog,
  loadClassificationUpdates,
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
  const [preview, setPreview] = useState<CatalogItem[]>([]);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!ready) return;
    const token = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const client = configured ? getSupabase() : null;
      const [items, profile] = await Promise.all([
        client
          ? loadCatalog(
              client,
              (items) => {
                if (token === generation.current) setPreview(items);
              },
              controller.signal,
            )
          : demoVideos.map((video) => ({ video, mine: false, uploader: null })),
        client && owner
          ? getCatalogProfile(client)
          : { admin: false, nickname: "" },
      ]);
      if (controller.signal.aborted || token !== generation.current) return;
      setCatalog({ items, ...profile });
      setPreview([]);
      setError(false);
      return items;
    } catch {
      if (!controller.signal.aborted && token === generation.current)
        setError(true);
    }
  }, [ready, configured, owner]);
  useEffect(() => {
    const onFocus = () => void refresh();
    const timer = setTimeout(onFocus, 0);
    window.addEventListener("focus", onFocus);
    return () => {
      request.current?.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  useEffect(() => {
    if (!catalog || !configured || !ready) return;
    const pending = catalog.items
      .filter(({ video }) => video.aiPending)
      .map(({ video }) => video.id);
    if (!pending.length) return;
    const client = getSupabase();
    if (!client) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (document.hidden) return;
        const updates = await loadClassificationUpdates(
          client,
          pending,
          signal,
        );
        if (signal.aborted || !updates.size) return;
        setCatalog((current) => {
          if (!current || current !== catalog) return current;
          return {
            ...current,
            items: current.items.map((item) => {
              const labels = updates.get(item.video.id);
              if (!labels) return item;
              const video = { ...item.video };
              delete video.aiPending;
              delete video.categories;
              delete video.categoriesManual;
              return { ...item, video: { ...video, ...labels } };
            }),
          };
        });
      } catch {
        // Keep the usable catalogue if the background read is unavailable.
      } finally {
        if (!signal.aborted) timer = setTimeout(poll, 20000);
      }
    };
    timer = setTimeout(poll, 20000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [catalog, configured, ready]);

  // Only remove confirmed public IDs locally. Leave the personal snapshot
  // alone, including private videos that share an ID with a removed work.
  const reconcileRemoved = useCallback(
    (ids: string[]) => {
      if (ids.length) {
        const removed = new Set(ids);
        setCatalog(
          (current) =>
            current && {
              ...current,
              items: current.items.filter(
                ({ video }) => !removed.has(video.id),
              ),
            },
        );
      }
      return refresh();
    },
    [refresh],
  );
  return {
    items: catalog?.items ?? preview,
    admin: catalog?.admin ?? false,
    nickname: catalog?.nickname,
    loaded: !!catalog,
    error,
    refresh,
    noteChanged(id: string, note: string) {
      setCatalog(
        (current) =>
          current && {
            ...current,
            items: current.items.map((item) =>
              item.video.id === id
                ? { ...item, video: { ...item.video, note } }
                : item,
            ),
          },
      );
      // Replace any in-flight page read that may predate the write.
      void refresh();
    },
    reconcileRemoved,
  };
}
