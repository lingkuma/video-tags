"use client";

import { useRef, useState } from "react";
import { demoTags, demoVideos, filterDemoVideos, type DemoVideo, type Platform } from "@/lib/demo-library";
import { messages as m } from "@/messages/zh-CN";

type InfoKind = "add" | "playlists" | "channels" | "profile" | "help" | "tags";
type DialogContent = { kind: InfoKind } | { kind: "detail"; video: DemoVideo };

function Mark({ className = "" }: { className?: string }) {
  return <svg aria-hidden="true" className={className} viewBox="0 0 32 32" fill="none"><path d="M6 8.5A2.5 2.5 0 0 1 8.5 6h15A2.5 2.5 0 0 1 26 8.5v15a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 6 23.5v-15Z" fill="currentColor"/><path d="M12 21V11l9 10V11" stroke="#fffaf3" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/><circle cx="24.5" cy="7.5" r="3.5" fill="#e27853" stroke="#fffaf3" strokeWidth="1.5"/></svg>;
}

function GridIcon() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><rect x="3" y="3" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.6"/><rect x="11.5" y="3" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.6"/><rect x="3" y="11.5" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.6"/><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.6"/></svg>;
}

function BookmarkIcon() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><path d="M5.5 4.25A1.75 1.75 0 0 1 7.25 2.5h5.5a1.75 1.75 0 0 1 1.75 1.75V17l-4.5-2.75L5.5 17V4.25Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>;
}

export default function Home() {
  const [query, setQuery] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [saved, setSaved] = useState(() => new Set(demoVideos.map((video) => video.id)));
  const [dialogContent, setDialogContent] = useState<DialogContent>({ kind: "help" });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const visibleVideos = filterDemoVideos(demoVideos, query, selectedTags, platform);
  const hasFilters = query !== "" || selectedTags.length > 0 || platform !== "all";

  function clearFilters() {
    setQuery("");
    setSelectedTags([]);
    setPlatform("all");
  }

  function toggleTag(tag: string) {
    setSelectedTags((current) => current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag]);
  }

  function toggleSaved(id: string) {
    setSaved((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openDialog(content: DialogContent, opener: HTMLButtonElement) {
    openerRef.current = opener;
    setDialogContent(content);
    dialogRef.current?.showModal();
  }

  const infoText = dialogContent.kind === "detail" ? null : {
    add: [m.dialog.addTitle, m.dialog.addBody],
    playlists: [m.dialog.playlistsTitle, m.dialog.playlistsBody],
    channels: [m.dialog.channelsTitle, m.dialog.channelsBody],
    profile: [m.dialog.profileTitle, m.dialog.profileBody],
    help: [m.dialog.helpTitle, m.dialog.helpBody],
    tags: [m.dialog.tagsTitle, m.dialog.tagsBody],
  }[dialogContent.kind];

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#library"><Mark className="brand-mark"/><span>{m.brand}<span className="brand-dot">.</span><small>{m.brandEnglish}</small></span></a>
        <div className="sidebar-section">
          <p className="sidebar-label">{m.yourSpace}</p>
          <a className="side-link active" href="#library"><GridIcon/>{m.library}<span className="side-count">{demoVideos.length}</span></a>
          <button className="side-link" onClick={(event) => openDialog({ kind: "playlists" }, event.currentTarget)}><BookmarkIcon/>{m.playlists}</button>
          <button className="side-link" onClick={(event) => openDialog({ kind: "channels" }, event.currentTarget)}><span className="side-icon" aria-hidden="true">◉</span>{m.channels}</button>
        </div>
        <div className="sidebar-section tag-section">
          <div className="sidebar-label-row"><p className="sidebar-label">{m.commonTags}</p><button className="tiny-add" aria-label={m.addTag} onClick={(event) => openDialog({ kind: "tags" }, event.currentTarget)}>＋</button></div>
          {demoTags.slice(0, 4).map((tag, index) => <button className={`side-link ${selectedTags.includes(tag) ? "active" : ""}`} key={tag} aria-pressed={selectedTags.includes(tag)} onClick={() => toggleTag(tag)}><span className={`tag-color ${["coral", "blue", "green", "yellow"][index]}`}/>{tag}</button>)}
        </div>
        <div className="sidebar-bottom">
          <div className="storage-note"><span className="sparkle" aria-hidden="true">✳</span><p>{m.storageNote}</p></div>
          <button className="profile" onClick={(event) => openDialog({ kind: "profile" }, event.currentTarget)}><span className="avatar">{m.demoAvatar}</span><span><strong>{m.demoIdentity}</strong><small>{m.profile}</small></span><span className="profile-more" aria-hidden="true">···</span></button>
        </div>
      </aside>

      <section className="workspace" id="library">
        <header className="topbar"><div className="breadcrumb">{m.space}<span>/</span><strong>{m.library}</strong></div><div className="topbar-actions"><button className="help-button" aria-label={m.help} onClick={(event) => openDialog({ kind: "help" }, event.currentTarget)}>?</button><button className="profile-mobile" aria-label={m.profile} onClick={(event) => openDialog({ kind: "profile" }, event.currentTarget)}>{m.demoAvatar}</button></div></header>
        <div className="content">
          <section className="welcome-row"><div><p className="eyebrow">{m.eyebrow}</p><h1>{m.welcomeStart}<span>{m.welcomeComma}</span><br className="mobile-break"/>{m.welcomeEnd}</h1><p className="welcome-copy">{m.welcomeCopy}</p></div><button className="add-button" aria-label={m.addVideo} onClick={(event) => openDialog({ kind: "add" }, event.currentTarget)}><span aria-hidden="true">＋</span>{m.addVideo}</button></section>
          <p className="demo-notice">{m.demoNotice}</p>
          <div className="search-row">
            <label className="search-box"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><circle cx="8.75" cy="8.75" r="5.75" stroke="currentColor" strokeWidth="1.7"/><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg><input type="search" aria-label={m.searchLabel} placeholder={m.searchPlaceholder} value={query} onChange={(event) => setQuery(event.target.value)}/></label>
            <label className="platform-select"><span className="sr-only">{m.platformLabel}</span><select value={platform} onChange={(event) => setPlatform(event.target.value as Platform | "all")}>{(Object.keys(m.platforms) as (Platform | "all")[]).map((value) => <option key={value} value={value}>{m.platforms[value]}</option>)}</select></label>
          </div>
          <div className="library-toolbar"><div className="filter-pills" role="group" aria-label={m.commonTags}><button className={`filter-pill ${selectedTags.length === 0 ? "selected" : ""}`} aria-pressed={selectedTags.length === 0} onClick={() => setSelectedTags([])}>{m.allTags}</button>{demoTags.map((tag) => <button className={`filter-pill ${selectedTags.includes(tag) ? "selected" : ""}`} aria-pressed={selectedTags.includes(tag)} key={tag} onClick={() => toggleTag(tag)}>{tag}</button>)}</div></div>
          <div className="filter-summary"><p>{m.filterHint}</p><button className="clear-button" disabled={!hasFilters} onClick={clearFilters}>{m.clearFilters}</button></div>
          <div className="results-line" role="status"><span>{m.resultCount(visibleVideos.length, demoVideos.length)}</span><span className="results-divider" aria-hidden="true"/><span>{m.savedCount(saved.size)}</span></div>
          {visibleVideos.length > 0 ? <section className="video-grid" aria-label={m.listLabel}>{visibleVideos.map((video) => (
            <article className="video-card" key={video.id}>
              <button className="video-cover" onClick={(event) => openDialog({ kind: "detail", video }, event.currentTarget)} aria-label={m.openDetails(video.title)} style={{ backgroundImage: `linear-gradient(180deg, transparent 40%, rgba(22, 24, 20, .6)), url("${video.image}")` }}>
                <span className="platform-badge">{m.platformBadges[video.platform]}</span><span className="duration">{video.duration}</span><span className="image-notice">{m.imageNotice}</span><span className="play-button" aria-hidden="true">↗</span>
              </button>
              <div className="video-info"><div className="video-heading"><div className="video-text"><h2><button className="title-button" onClick={(event) => openDialog({ kind: "detail", video }, event.currentTarget)}>{video.title}</button></h2><p>{video.creator}<span className="meta-dot">·</span>{m.platforms[video.platform]}</p></div><button className={`icon-button save-button ${saved.has(video.id) ? "is-saved" : ""}`} aria-pressed={saved.has(video.id)} aria-label={saved.has(video.id) ? m.unsaveVideo(video.title) : m.saveVideo(video.title)} onClick={() => toggleSaved(video.id)}><BookmarkIcon/></button></div><div className="tag-list">{video.tags.map((tag) => <button className={`tag ${selectedTags.includes(tag) ? "selected" : ""}`} aria-pressed={selectedTags.includes(tag)} onClick={() => toggleTag(tag)} key={tag}>{tag}</button>)}</div></div>
            </article>
          ))}</section> : <section className="empty-state"><GridIcon/><h2>{m.emptyTitle}</h2><p>{m.emptyLibrary}</p><button className="add-button" onClick={clearFilters}>{m.clearFilters}</button></section>}
          {visibleVideos.length > 0 && <div className="load-more"><span/>{m.endOfList}<span/></div>}
          <footer className="footer-note">{m.footer}<span aria-hidden="true">✳</span></footer>
        </div>
      </section>

      <nav className="mobile-nav" aria-label={m.mainNavigation}>
        <a className="mobile-nav-active" href="#library"><GridIcon/><span>{m.mobile.library}</span></a>
        <button onClick={(event) => openDialog({ kind: "playlists" }, event.currentTarget)}><BookmarkIcon/><span>{m.mobile.playlists}</span></button>
        <button onClick={(event) => openDialog({ kind: "add" }, event.currentTarget)}><span className="mobile-add" aria-hidden="true">＋</span><span>{m.mobile.add}</span></button>
        <button onClick={(event) => openDialog({ kind: "channels" }, event.currentTarget)}><span className="side-icon" aria-hidden="true">◉</span><span>{m.mobile.channels}</span></button>
        <button onClick={(event) => openDialog({ kind: "profile" }, event.currentTarget)}><span className="avatar mobile-avatar" aria-hidden="true">{m.demoAvatar}</span><span>{m.mobile.profile}</span></button>
      </nav>

      <dialog ref={dialogRef} className="library-dialog" aria-labelledby="dialog-title" aria-describedby="dialog-description" onClose={() => { if (openerRef.current?.isConnected) openerRef.current.focus(); }}>
        <div className="dialog-header"><p className="eyebrow">{m.space}</p><button className="dialog-close" autoFocus aria-label={m.dialog.close} onClick={() => dialogRef.current?.close()}>×</button></div>
        {dialogContent.kind === "detail" ? <>
          <p className="dialog-kicker">{m.dialog.detailTitle}</p><h2 id="dialog-title">{dialogContent.video.title}</h2><p id="dialog-description">{m.dialog.detailNotice}</p>
          <dl className="detail-metadata"><div><dt>{m.dialog.channel}</dt><dd>{dialogContent.video.creator}</dd></div><div><dt>{m.dialog.platform}</dt><dd>{m.platforms[dialogContent.video.platform]}</dd></div><div><dt>{m.dialog.duration}</dt><dd>{dialogContent.video.duration}</dd></div><div><dt>{m.dialog.tags}</dt><dd>{dialogContent.video.tags.join(" · ")}</dd></div></dl>
          <p className="dialog-session-note">{m.dialog.sessionNote}</p><div className="dialog-actions"><button className="secondary-button" onClick={() => dialogRef.current?.close()}>{m.dialog.close}</button><button className="add-button" aria-pressed={saved.has(dialogContent.video.id)} onClick={() => toggleSaved(dialogContent.video.id)}>{saved.has(dialogContent.video.id) ? m.unsave : m.save}</button></div>
        </> : <><h2 id="dialog-title">{infoText?.[0]}</h2><p id="dialog-description">{infoText?.[1]}</p><div className="dialog-actions"><button className="secondary-button" onClick={() => dialogRef.current?.close()}>{dialogContent.kind === "add" ? m.dialog.cancel : m.dialog.understood}</button></div></>}
      </dialog>
    </main>
  );
}
