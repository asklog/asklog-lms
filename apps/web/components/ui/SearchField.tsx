"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { claimShortcut, onShortcutChange, shortcutEnabled } from "@/lib/shortcuts";
import { Icon } from "./Icon";
import styles from "./SearchField.module.css";

interface SearchFieldProps {
  /** Hero (64 px, 2 px ink border) on home; a 44 px bar elsewhere. */
  variant?: "hero" | "bar";
  defaultValue?: string;
  placeholder?: string;
  /** The placeholder on a phone, where the long one would be cut off. */
  placeholderShort?: string;
  /** Called instead of navigating to /search. */
  onSearch?: (query: string) => void;
  autoFocus?: boolean;
  className?: string;
  /** Take the "/" shortcut while this field is on screen. */
  shortcut?: boolean;
}

/**
 * Search any topic. A field with `shortcut` is focused by "/" from anywhere
 * on the page, unless the learner turned the shortcut off.
 */
export function SearchField({
  variant = "bar",
  defaultValue = "",
  placeholder = "Search any topic",
  placeholderShort,
  onSearch,
  autoFocus,
  className,
  shortcut = false,
}: SearchFieldProps) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue);
  const narrow = useNarrow(placeholderShort !== undefined);

  useEffect(() => setValue(defaultValue), [defaultValue]);

  const [hint, setHint] = useState(false);

  useEffect(() => {
    if (!shortcut) return;
    const update = () => setHint(shortcutEnabled());
    update();
    const release = claimShortcut(() => input.current);
    const unsubscribe = onShortcutChange(update);
    return () => {
      release();
      unsubscribe();
    };
  }, [shortcut]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = value.trim();
    if (!q) {
      input.current?.focus();
      return;
    }
    if (onSearch) onSearch(q);
    else router.push(`/search?q=${encodeURIComponent(q)}`);
  }

  const hero = variant === "hero";
  const active = !hero && value.length > 0;
  return (
    <form
      role="search"
      onSubmit={submit}
      className={[styles.field, styles[variant], active && styles.active, className].filter(Boolean).join(" ")}
    >
      <Icon name="search" size={hero ? 22 : 18} strokeWidth={2} className={styles.icon} />
      <input
        ref={input}
        type="search"
        name="q"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={narrow && placeholderShort ? placeholderShort : placeholder}
        aria-label="Search any topic"
        autoComplete="off"
        enterKeyHint="search"
        autoFocus={autoFocus}
        className={styles.input}
      />
      {hero ? (
        <button type="submit" className={styles.submit}>
          Search
        </button>
      ) : value ? (
        <button
          type="button"
          className={`${styles.clear} hit`}
          aria-label="Clear search"
          onClick={() => {
            setValue("");
            input.current?.focus();
          }}
        >
          <Icon name="close" size={16} strokeWidth={2} />
        </button>
      ) : hint ? (
        <kbd className={styles.kbd} aria-hidden="true">
          /
        </kbd>
      ) : null}
    </form>
  );
}

/** Whether the window is phone width; only listens when asked to. */
function useNarrow(listen: boolean): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!listen) return;
    const query = window.matchMedia("(max-width: 720px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [listen]);
  return narrow;
}
