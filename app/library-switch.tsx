import { Bell, Globe, LockKeyhole } from "lucide-react";
import { messages as m } from "@/messages/zh-CN";
import styles from "./library-switch.module.css";

type LibraryTab = "library" | "personal" | "updates";

export function LibrarySwitch({
  active,
  unread,
  onChange,
}: {
  active: LibraryTab;
  unread: number;
  onChange: (tab: LibraryTab) => void;
}) {
  return (
    <nav className={styles.switcher} aria-label={m.nav}>
      {(["library", "personal", "updates"] as const).map((tab) => {
        const Icon =
          tab === "library" ? Globe : tab === "updates" ? Bell : LockKeyhole;
        return (
          <button
            key={tab}
            type="button"
            aria-current={active === tab ? "page" : undefined}
            onClick={() => {
              if (tab !== active) onChange(tab);
            }}
          >
            <Icon size={16} aria-hidden="true" />
            {m.shortTabs[tab]}
            {tab === "updates" && unread > 0 && (
              <b>{unread > 99 ? "99+" : unread}</b>
            )}
          </button>
        );
      })}
    </nav>
  );
}
