import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { CatalogItem } from "@/lib/supabase/catalog";
import {
  canConfirmRemoval,
  filterManagement,
  initialFilters,
  loadCatalogChannels,
  managementPage,
  removalLimit,
  removeCatalogWorks,
  selectedInResults,
  selectItems,
  uploaderKey,
  type ChannelsByWork,
  type Dimension,
  type ManagementFilters,
} from "@/lib/catalog-management";
import { managementMessages as m } from "@/messages/catalog-management";
import { messages as common } from "@/messages/zh-CN";
import s from "./catalog-management.module.css";

type Props = {
  items: CatalogItem[];
  client: SupabaseClient;
  userId: string;
  onRemoved: (ids: string[]) => void;
  onClose: () => void;
};

const dimensions: Dimension[] = ["platform", "uploader", "creator", "channel"];
const noChannels: ChannelsByWork = new Map();
const collator = new Intl.Collator("zh-CN", { numeric: true });

function failureMessage(error: unknown) {
  const code =
    error && typeof error === "object" && "code" in error ? error.code : "";
  if (code === "42501") return m.denied;
  if (code === "PT409") return m.userChanged;
  if (code === "PT404") return m.changed;
  return m.failed;
}

function ConfirmRemoval({
  preview,
  total,
  matches,
  filters,
  active,
  busy,
  onCancel,
  onSubmit,
}: {
  preview: CatalogItem[];
  total: number;
  matches: number;
  filters: string;
  active: Set<string>;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (ids: string[]) => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const ids = preview.map((item) => item.video.id);
  const n = ids.length;
  const changed = active.size !== n || ids.some((key) => !active.has(key));
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={s.confirm}
      aria-labelledby={id}
      aria-describedby={id + "-effect"}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{m.confirm(n)}</h2>
        <button
          type="button"
          disabled={busy}
          aria-label={common.close}
          onClick={onCancel}
        >
          <X size={18} />
        </button>
      </div>
      <p id={id + "-effect"}>{m.effect}</p>
      <div className={s.review}>
        <strong>
          {n === total ? m.entireLibrary : m.affected(n, matches)}
        </strong>
        <p>{filters || m.unfiltered}</p>
        <ul>
          {preview.slice(0, 5).map(({ video }) => (
            <li key={video.id}>
              <bdi>{video.title}</bdi> · {video.externalId ?? video.id}
            </li>
          ))}
        </ul>
        {n > 5 && <p>{m.other(n - 5)}</p>}
      </div>
      {changed ? (
        <p role="alert">{m.changed}</p>
      ) : (
        n >= 10 && (
          <label>
            {m.typeNumber(n)}
            <input
              inputMode="numeric"
              autoComplete="off"
              maxLength={5}
              value={typed}
              disabled={busy}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
        )
      )}
      <div className={s.actions}>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onCancel}
        >
          {common.cancel}
        </button>
        <button
          type="button"
          className={s.remove}
          disabled={busy || !canConfirmRemoval(ids, active, typed)}
          onClick={() => onSubmit(ids)}
        >
          {busy ? m.removing : m.submit(n)}
        </button>
      </div>
    </dialog>
  );
}

export function CatalogManagement({
  items,
  client,
  userId,
  onRemoved,
  onClose,
}: Props) {
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set<string>());
  const [review, setReview] = useState(false);
  const [preview, setPreview] = useState<CatalogItem[]>();
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const start = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [association, setAssociation] = useState<ChannelsByWork | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30000),
    ]);
    loadCatalogChannels(client, signal)
      .then((data) => {
        if (!controller.signal.aborted) setAssociation(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAssociation(null);
      });
    return () => controller.abort();
  }, [client, items, retry]);

  const channels = association ?? noChannels;
  const channelLabels = useMemo(
    () =>
      new Map(
        [...channels.values()].map((row) => [
          row.channel_id,
          row.channel_name + " · " + row.channel_id,
        ]),
      ),
    [channels],
  );
  function label(key: Dimension | "tags", value: string) {
    if (key === "platform")
      return common.platforms[value as "bilibili" | "youtube"];
    if (key === "channel") return channelLabels.get(value) ?? value;
    if (key === "uploader")
      return value === "sample"
        ? common.system
        : value === "unknown"
          ? common.unavailable
          : value.slice(5);
    return value;
  }
  const { results, counts } = useMemo(
    () => filterManagement(items, filters, channels),
    [items, filters, channels],
  );
  const picked = selectedInResults(results, selected);
  const active = new Set(picked.map((item) => item.video.id));
  const reviewOnly = review && active.size > 0;
  const { current, pages, rows } = managementPage(
    reviewOnly ? picked : results,
    page,
  );
  const pageCount = selectedInResults(rows, active).length;
  const applied = dimensions.filter((k) => filters[k]);
  const description = [
    filters.query.trim(),
    ...applied.map((k) => m[k] + "「" + label(k, filters[k]) + "」"),
    ...filters.tags.map((tag) => "#" + tag),
  ]
    .filter(Boolean)
    .join(" · ");

  function update(patch: Partial<ManagementFilters>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    setPage(1);
    setReview(false);
    setNotice(undefined);
    // Narrowing then clearing a filter must never silently reselect hidden IDs.
    setSelected(
      new Set(
        filterManagement(picked, next, channels).results.map(
          (item) => item.video.id,
        ),
      ),
    );
  }
  function select(group: CatalogItem[], enabled: boolean) {
    const next = selectItems(active, group, enabled);
    setSelected(next);
    if (!next.size) setReview(false);
    setNotice(undefined);
  }
  function go(next: number) {
    setPage(next);
    start.current?.scrollIntoView({ block: "start" });
  }
  function toggleTag(tag: string) {
    update({
      tags: filters.tags.includes(tag)
        ? filters.tags.filter((t) => t !== tag)
        : [...filters.tags, tag],
    });
  }
  async function submit(ids: string[]) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    let confirmed: string[] = [];
    try {
      const count = await removeCatalogWorks(client, userId, ids);
      confirmed = ids;
      setNotice({ message: m.done(count, ids.length - count) });
    } catch (error) {
      setNotice({ message: failureMessage(error), error: true });
    } finally {
      sending.current = false;
      setBusy(false);
      setPreview(undefined);
      setSelected(new Set());
      setReview(false);
      go(1);
      onRemoved(confirmed);
    }
  }

  function filterMenu(key: Dimension | "tags") {
    const value = key === "tags" ? "" : filters[key];
    const options = new Map(counts[key]);
    if (value && !options.has(value)) options.set(value, 0);
    const sorted = [...options].sort(
      ([a, n], [b, m]) => m - n || collator.compare(a, b),
    );
    return (
      <label key={key}>
        {m[key]}
        <select
          value={value}
          aria-label={m[key]}
          data-active={!!value}
          disabled={!value && !options.size}
          onChange={(e) => {
            if (key === "tags") {
              if (e.target.value) toggleTag(e.target.value);
            } else update({ [key]: e.target.value });
          }}
        >
          <option value="">
            {key === "channel" && association === undefined
              ? m.channelLoading
              : key === "tags" && filters.tags.length
                ? m.addTag
                : common.all}
          </option>
          {sorted.map(([v, count]) => (
            <option key={v} value={v}>
              {m.countOption(label(key, v), count)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function quickFilter(key: Dimension | "tags", value: string, short?: string) {
    if (!value) return <span>{common.noName}</span>;
    const text = label(key, value);
    const chosen =
      key === "tags" ? filters.tags.includes(value) : filters[key] === value;
    return (
      <button
        type="button"
        key={value}
        aria-pressed={chosen}
        title={m.filterBy(m[key], text)}
        aria-label={m.filterBy(m[key], text)}
        onClick={() => {
          if (key === "tags") toggleTag(value);
          else update({ [key]: chosen ? "" : value });
          controls.current?.scrollIntoView({ block: "start" });
        }}
      >
        <bdi>{short ?? text}</bdi>
      </button>
    );
  }
  const pager = pages > 1 && (
    <div className={s.pager}>
      <button
        type="button"
        className="secondary"
        aria-label={m.previous}
        disabled={current === 1}
        onClick={() => go(current - 1)}
      >
        <ChevronLeft />
      </button>
      <select
        value={current}
        aria-label={m.goPage}
        onChange={(e) => go(Number(e.target.value))}
      >
        {Array.from({ length: pages }, (_, index) => (
          <option key={index} value={index + 1}>
            {m.page(index + 1, pages)}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="secondary"
        aria-label={m.next}
        disabled={current === pages}
        onClick={() => go(current + 1)}
      >
        <ChevronRight />
      </button>
    </div>
  );
  return (
    <section className={s.panel} aria-label={m.title}>
      <div className="heading">
        <h1>{m.title}</h1>
        <span>{m.total(items.length)}</span>
        <button type="button" className="secondary" onClick={onClose}>
          <ArrowLeft />
          {m.back}
        </button>
      </div>
      <div className={s.searchRow}>
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={m.search}
            placeholder={m.search}
            maxLength={160}
            value={filters.query}
            onChange={(e) => update({ query: e.target.value })}
          />
        </label>
        <button
          className="secondary"
          type="button"
          disabled={!description}
          onClick={() => update(initialFilters)}
        >
          {common.clear}
        </button>
      </div>
      <div
        className={s.filters}
        ref={controls}
        role="group"
        aria-label={m.filters}
      >
        {dimensions.map(filterMenu)}
        {filterMenu("tags")}
      </div>
      {association === null && (
        <p role="alert">
          {m.channelFailed}
          <button
            type="button"
            onClick={() => {
              setAssociation(undefined);
              setRetry((n) => n + 1);
            }}
          >
            {common.tryAgain}
          </button>
        </p>
      )}
      {(applied.length > 0 || filters.tags.length > 0) && (
        <div className={s.tags} role="group" aria-label={m.applied}>
          {applied.map((key) => (
            <button
              key={key}
              type="button"
              aria-label={m.clearField(m[key])}
              onClick={() => update({ [key]: "" })}
            >
              <bdi>
                {m[key]} · {label(key, filters[key])}
              </bdi>
              <X size={14} />
            </button>
          ))}
          {filters.tags.length > 1 && m.tagHint}
          {filters.tags.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-label={common.removeTag(tag)}
              onClick={() => toggleTag(tag)}
            >
              <bdi>#{tag}</bdi>
              <X size={14} />
            </button>
          ))}
        </div>
      )}
      {filters.channel && <p>{m.channelHint}</p>}
      <div className={s.scope} ref={start}>
        <strong role="status">{m.matches(results.length)}</strong>
        {pager}
      </div>
      <div className={s.toolbar}>
        <label>
          <input
            type="checkbox"
            aria-label={m.selectPage(rows.length)}
            disabled={!rows.length}
            checked={!!rows.length && pageCount === rows.length}
            ref={(box) => {
              if (box)
                box.indeterminate = pageCount > 0 && pageCount < rows.length;
            }}
            onChange={(e) => select(rows, e.target.checked)}
          />
          {m.selectPage(rows.length)}
        </label>
        <button
          type="button"
          disabled={!results.length || active.size === results.length}
          onClick={() => select(results, true)}
        >
          {description
            ? m.selectAll(results.length)
            : m.selectLibrary(results.length)}
        </button>
        <div className={s.batch}>
          <strong role="status">{m.selected(active.size)}</strong>
          {active.size > 0 && (
            <>
              <button
                type="button"
                aria-pressed={reviewOnly}
                onClick={() => {
                  setReview(!reviewOnly);
                  go(1);
                }}
              >
                {reviewOnly ? m.showAll : m.selectedOnly}
              </button>
              <button type="button" onClick={() => select(picked, false)}>
                {m.clear}
              </button>
            </>
          )}
          <button
            type="button"
            className={s.remove}
            disabled={!active.size || active.size > removalLimit || busy}
            onClick={() => setPreview(picked)}
          >
            <Trash2 size={15} />
            {m.remove}
          </button>
        </div>
      </div>
      {active.size > removalLimit && (
        <p role="alert">{m.overLimit(removalLimit)}</p>
      )}
      {notice && (
        <p role={notice.error ? "alert" : "status"}>{notice.message}</p>
      )}
      {!rows.length ? (
        <div className={s.empty}>{common.empty}</div>
      ) : (
        <>
          <div className={s.columns} aria-hidden="true">
            <span>{m.titleColumn}</span>
            <span>{m.creator}</span>
            <span>{m.uploader}</span>
            <span>{m.tags}</span>
          </div>
          <ul className={s.list}>
            {rows.map((item) => {
              const { video } = item;
              const channel = channels.get(video.id);
              return (
                <li key={video.id} data-selected={active.has(video.id)}>
                  <div className={s.title}>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={m.workSelect(video.title)}
                        checked={active.has(video.id)}
                        onChange={(e) => select([item], e.target.checked)}
                      />
                      <span>
                        <bdi>{video.title}</bdi>
                        <small>
                          {common.platforms[video.platform]} ·{" "}
                          {video.externalId ?? video.id}
                        </small>
                      </span>
                    </label>
                    {video.watchUrl && (
                      <a
                        href={video.watchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={m.view(video.title)}
                      >
                        <ExternalLink size={15} />
                      </a>
                    )}
                  </div>
                  <div className={s.by}>
                    <span>{m.creator}</span>
                    {quickFilter("creator", video.creator)}
                    {channel && (
                      <div>
                        {m.channel} ·{" "}
                        {quickFilter(
                          "channel",
                          channel.channel_id,
                          channel.channel_name,
                        )}
                      </div>
                    )}
                  </div>
                  <div className={s.by}>
                    <span>{m.uploader}</span>
                    {quickFilter("uploader", uploaderKey(item))}
                  </div>
                  <div className={s.tags}>
                    {video.tags.map((tag) => quickFilter("tags", tag))}
                  </div>
                </li>
              );
            })}
          </ul>
          {pager}
        </>
      )}
      {preview && (
        <ConfirmRemoval
          preview={preview}
          total={items.length}
          matches={results.length}
          filters={description}
          active={active}
          busy={busy}
          onCancel={() => setPreview(undefined)}
          onSubmit={submit}
        />
      )}
    </section>
  );
}
