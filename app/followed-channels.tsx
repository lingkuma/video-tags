import { useId, useState } from "react";
import {
  CheckCheck,
  Plus,
  RefreshCw,
  Rss,
  Search,
  Settings2,
} from "lucide-react";
import { summarizeFeed, type ChannelFeed } from "@/lib/channel-feed";
import { feedMessages as m } from "@/messages/channel-feed";
import { messages } from "@/messages/zh-CN";
import type { useChannelFeed } from "./use-channel-feed";
import s from "./followed-channels.module.css";

type Props = {
  feed: ReturnType<typeof useChannelFeed>;
  selected: string | null;
  onSelect: (channelId: string | null) => void;
  onImport?: () => void;
  signedIn: boolean;
  signIn: () => void;
};

const formatTime = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function checkStatus(channel: ChannelFeed["channels"][number]) {
  const time = channel.checked_at
    ? m.checked(formatTime.format(new Date(channel.checked_at)))
    : "";
  return channel.error
    ? [m.errorCheck, time].filter(Boolean).join(" · ")
    : time || m.pending;
}

export function FollowedChannels({
  feed,
  selected,
  onSelect,
  onImport,
  signedIn,
  signIn,
}: Props) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<boolean>();
  const { counts, unread, followed, matches } = summarizeFeed(feed, query);
  const expanded = open ?? !followed.length;
  const active = followed.find((item) => item.id === selected);
  const checking = active ? [active] : followed.filter((item) => item.error);
  return (
    <section className={s.feed} aria-label={m.following}>
      <div className={s.toolbar}>
        <Rss size={15} aria-hidden="true" />
        <strong>{followed.length ? m.count(unread) : m.browse}</strong>
        {signedIn && unread > 0 && (
          <button
            type="button"
            disabled={feed.busy}
            onClick={() => void feed.markRead(null)}
          >
            <CheckCheck size={15} />
            {m.readAll}
          </button>
        )}
        <button
          type="button"
          className={s.manage}
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setOpen(!expanded)}
        >
          <Settings2 size={15} />
          {m.manage}
        </button>
        <button
          type="button"
          disabled={feed.loading || feed.busy}
          aria-label={m.refresh}
          title={m.refresh}
          onClick={() => void feed.refresh()}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {feed.error && (
        <p role="alert" className={s.issue}>
          {m.error}
        </p>
      )}
      {followed.length > 0 && (
        <div className={s.pills} role="group" aria-label={m.following}>
          <button
            type="button"
            aria-pressed={!active}
            onClick={() => onSelect(null)}
          >
            {m.all}
          </button>
          {followed.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={active?.id === item.id}
              title={item.title + " · " + checkStatus(item)}
              onClick={() => onSelect(active?.id === item.id ? null : item.id)}
            >
              <span>{item.title}</span>
              {counts.has(item.id) && (
                <b>
                  {m.new} {counts.get(item.id)}
                </b>
              )}
            </button>
          ))}
        </div>
      )}
      {!expanded &&
        checking.slice(0, 2).map((item) => (
          <p key={item.id} className={item.error ? s.issue : undefined}>
            {item.title} · {checkStatus(item)}
          </p>
        ))}
      <div id={id} hidden={!expanded}>
        {!followed.length && <p>{m.explain}</p>}
        <div className={s.searchRow}>
          <label>
            <Search size={15} />
            <input
              type="search"
              placeholder={m.search}
              aria-label={m.search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {onImport && (
            <button type="button" onClick={onImport}>
              <Plus size={15} />
              {m.import}
            </button>
          )}
        </div>
        <ul className={s.list}>
          {matches.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <small>
                  {messages.platforms[item.platform]} · {item.external_id}
                </small>
                <small className={item.error ? s.issue : undefined}>
                  {checkStatus(item)}
                </small>
              </div>
              <button
                type="button"
                aria-pressed={item.following}
                disabled={feed.busy}
                aria-label={
                  (signedIn
                    ? item.following
                      ? m.unfollow
                      : m.follow
                    : m.signIn) +
                  " " +
                  item.title
                }
                onClick={async () => {
                  if (!signedIn) return signIn();
                  setOpen(true);
                  if (item.following && selected === item.id) onSelect(null);
                  await feed.follow(item.id, !item.following);
                }}
              >
                {signedIn ? (item.following ? m.unfollow : m.follow) : m.signIn}
              </button>
            </li>
          ))}
        </ul>
        {!matches.length && !feed.error && (
          <p role="status">
            {feed.loading
              ? m.loading
              : feed.channels.length
                ? m.noMatch
                : m.empty}
          </p>
        )}
      </div>
    </section>
  );
}
