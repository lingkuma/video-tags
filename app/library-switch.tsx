import { Globe, LockKeyhole } from "lucide-react";
import { messages as m } from "@/messages/zh-CN";
import styles from "./library-switch.module.css";

type LibraryTab = "library" | "personal";

export function LibrarySwitch({
  active,
  onChange,
}: {
  active: LibraryTab;
  onChange: (tab: LibraryTab) => void;
}) {
  return (
    <nav className={styles.switcher} aria-label={m.nav}>
      {(["library", "personal"] as const).map((tab) => {
        const Icon = tab === "library" ? Globe : LockKeyhole;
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
            {m[tab]}
          </button>
        );
      })}
    </nav>
  );
}
