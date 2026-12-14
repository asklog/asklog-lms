import Link from "next/link";
import type { AnchorHTMLAttributes, ReactNode } from "react";

/** A link inside the site, or one that leaves it (opens in a new tab and says so). */
export function SmartLink({
  href,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  if (!isExternal(href)) {
    return (
      <Link href={href} {...rest}>
        {children}
      </Link>
    );
  }
  const label = rest["aria-label"];
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      {...rest}
      aria-label={label ? `${label} (opens in a new tab)` : undefined}
    >
      {children}
      {!label && <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  );
}

export function isExternal(href: string): boolean {
  return /^https?:/.test(href);
}

/** A SmartLink, or the same content unlinked while its page does not exist (`href` null). */
export function MaybeLink({
  href,
  children,
  className,
  ...rest
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string | null; children: ReactNode }) {
  if (href === null) return <span className={className}>{children}</span>;
  return (
    <SmartLink href={href} className={className} {...rest}>
      {children}
    </SmartLink>
  );
}
