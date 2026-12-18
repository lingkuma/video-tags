"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { Grid2X2, Grid3X3 } from "lucide-react";
import { densityMessages as m } from "@/messages/density";
import styles from "./density.module.css";

type Density = "compact" | "relaxed";
const storageKey = "shiying.density";
const changeEvent = "shiying:density";
let temporaryDensity: Density | undefined;

function readDensity(): Density {
  if (temporaryDensity) return temporaryDensity;
  try {
    return localStorage.getItem(storageKey) === "relaxed"
      ? "relaxed"
      : "compact";
  } catch {
    return document.documentElement.dataset.density === "relaxed"
      ? "relaxed"
      : "compact";
  }
}

function subscribe(update: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) {
      temporaryDensity = undefined;
      update();
    }
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(changeEvent, update);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changeEvent, update);
  };
}

function selectDensity(density: Density) {
  document.documentElement.dataset.density = density;
  try {
    localStorage.setItem(storageKey, density);
    temporaryDensity = undefined;
  } catch {
    temporaryDensity = density;
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function DensitySwitch() {
  const density = useSyncExternalStore(subscribe, readDensity, () => "compact");
  useLayoutEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);
  return (
    <div className={styles.switcher} role="group" aria-label={m.group}>
      {(["compact", "relaxed"] as const).map((value) => {
        const Icon = value === "compact" ? Grid3X3 : Grid2X2;
        return (
          <button
            type="button"
            key={value}
            aria-pressed={density === value}
            aria-label={m[value]}
            title={m[value]}
            onClick={() => selectDensity(value)}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{m[value]}</span>
          </button>
        );
      })}
    </div>
  );
}
