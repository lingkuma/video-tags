import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/browser";
import {
  emptyFeed,
  hasNewUpdates,
  loadChannelFeed,
  readChannelUpdates,
  setChannelFollow,
} from "@/lib/channel-feed";

export function useChannelFeed(
  configured: boolean,
  owner: string | undefined,
  onNew: () => void,
) {
  const [snapshot, setSnapshot] = useState({ owner, data: emptyFeed });
  const [loading, setLoading] = useState(configured);
  const [issue, setIssue] = useState({ owner, failed: false });
  const [operationState, setOperationState] = useState({ owner, busy: false });
  const previous = useRef(emptyFeed);
  const request = useRef<AbortController | null>(null);
  const notify = useRef(onNew);
  const generation = useRef(0);
  const pending = useRef(0);
  const invalidate = useCallback(() => {
    generation.current += 1;
  }, []);
  useEffect(() => {
    notify.current = onNew;
  }, [onNew]);

  const refresh = useCallback(async () => {
    if (!configured || pending.current) return;
    const client = getSupabase();
    if (!client) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const data = await loadChannelFeed(client, controller.signal);
      if (controller.signal.aborted) return;
      const changed = hasNewUpdates(previous.current, data);
      previous.current = data;
      setSnapshot({ owner, data });
      setIssue({ owner, failed: false });
      if (changed) notify.current();
    } catch {
      if (!controller.signal.aborted) setIssue({ owner, failed: true });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [configured, owner]);

  useEffect(() => {
    if (!configured) return;
    const check = () => {
      if (!document.hidden && !request.current) void refresh();
    };
    const initial = window.setTimeout(check, 0);
    const interval = window.setInterval(check, owner ? 120_000 : 600_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      request.current?.abort();
      request.current = null;
      previous.current = emptyFeed;
      invalidate();
      pending.current = 0;
    };
  }, [configured, owner, refresh, invalidate]);

  const mutate = useCallback(
    async (
      operation: (
        client: NonNullable<ReturnType<typeof getSupabase>>,
      ) => Promise<void>,
    ) => {
      const client = configured && owner ? getSupabase() : null;
      if (!client) return false;
      const token = generation.current;
      request.current?.abort();
      pending.current++;
      setOperationState({ owner, busy: true });
      let failed = false;
      try {
        await operation(client);
      } catch {
        failed = true;
      } finally {
        if (token === generation.current) {
          pending.current--;
          if (!pending.current) {
            await refresh();
            if (token === generation.current && !pending.current)
              setOperationState({ owner, busy: false });
          }
          if (failed && token === generation.current)
            setIssue({ owner, failed: true });
        }
      }
      return !failed;
    },
    [configured, owner, refresh],
  );

  const markRead = useCallback(
    (workId: string | null) =>
      mutate((client) => readChannelUpdates(client, workId)),
    [mutate],
  );
  const follow = useCallback(
    (id: string, enabled: boolean) =>
      mutate((client) => setChannelFollow(client, id, enabled)),
    [mutate],
  );
  return {
    ...(configured && snapshot.owner === owner ? snapshot.data : emptyFeed),
    refresh,
    markRead,
    follow,
    error: configured && issue.owner === owner && issue.failed,
    loading: configured && loading,
    busy: configured && operationState.owner === owner && operationState.busy,
  };
}
