"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { buttonClass } from "@/components/ui/Button";
import { signInHref, signOut, useSession } from "@/lib/auth";
import styles from "./AccountMenu.module.css";

/** Keeps the account corner's size while it loads, so the header does not jump. */
export function AccountPlaceholder() {
  return <span className={styles.placeholder} aria-hidden="true" />;
}

/**
 * The header's account corner: "Sign in" when signed out (or when the api
 * cannot be asked), the learner's menu when in. It reads the query string, so
 * render it inside a Suspense boundary.
 */
export function AccountMenu() {
  const session = useSession();
  const path = usePathname();
  const query = useSearchParams().toString();

  if (session.status === "loading") return <AccountPlaceholder />;
  if (session.status === "signed-in") {
    const { user } = session;
    return <Menu name={user.name || user.email} email={user.email} />;
  }
  // Back to this page with its record or search: /topic?slug=..., /search?q=...
  return (
    <Link href={signInHref(query ? `${path}?${query}` : path)} className={buttonClass({ variant: "ink", size: "sm" })}>
      Sign in
    </Link>
  );
}

function Menu({ name, email }: { name: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // On success the session goes away and the header shows "Sign in"; on
  // failure the menu stays open, says so, and the button tries again.
  async function leave() {
    setLeaving(true);
    setFailed(false);
    const done = await signOut();
    setLeaving(false);
    if (!done) setFailed(true);
  }

  return (
    <div ref={root} className={styles.root}>
      <button
        ref={trigger}
        type="button"
        className={styles.trigger}
        aria-label={`Account: ${name}`}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          setOpen((value) => !value);
          setFailed(false);
        }}
      >
        <Avatar name={name} />
      </button>
      {open && (
        <div id={menuId} className={styles.panel}>
          <div className={styles.who}>
            <p className={styles.name}>{name}</p>
            {name !== email && <p className={styles.email}>{email}</p>}
          </div>
          {failed && (
            <p className={styles.failure} role="alert">
              Could not sign out. Check your connection and try again.
            </p>
          )}
          <Link href="/privacy" className={styles.item} onClick={() => setOpen(false)}>
            Privacy
          </Link>
          <button type="button" className={styles.item} onClick={leave} disabled={leaving}>
            {leaving ? "Signing out…" : failed ? "Try signing out again" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}
