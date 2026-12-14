import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import styles from "./Button.module.css";

/**
 * amber plays a moment (one per view), ink commits (start, sign in), outline
 * is secondary, teal marks progress, soft and ghost are low weight.
 */
export type ButtonVariant = "amber" | "ink" | "outline" | "teal" | "soft" | "ghost";

interface CommonProps {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  icon?: IconName;
  iconEnd?: IconName;
  block?: boolean;
  children: ReactNode;
  className?: string;
}

type AsButton = CommonProps & ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };
type AsLink = CommonProps & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

export function buttonClass({
  variant = "outline",
  size = "md",
  block = false,
  className,
}: Pick<CommonProps, "variant" | "size" | "block" | "className">): string {
  return [styles.button, styles[variant], styles[size], block && styles.block, className]
    .filter(Boolean)
    .join(" ");
}

export function Button(props: AsButton | AsLink) {
  const { variant, size, icon, iconEnd, block, className, children, ...rest } = props;
  const cls = buttonClass({ variant, size, block, className });
  const iconSize = size === "sm" ? 14 : 16;
  const body = (
    <>
      {icon && <Icon name={icon} size={iconSize} strokeWidth={2.2} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={iconSize} strokeWidth={2} />}
    </>
  );

  if (rest.href !== undefined) {
    const { href, ...anchor } = rest as AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };
    if (/^https?:/.test(href)) {
      return (
        <a href={href} className={cls} target="_blank" rel="noreferrer" {...anchor}>
          {body}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      );
    }
    return (
      <Link href={href} className={cls} {...anchor}>
        {body}
      </Link>
    );
  }

  const { type = "button", ...button } = rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button type={type} className={cls} {...button}>
      {body}
    </button>
  );
}

/** The mono timecode inside a button, such as "Play from 2:14:30". */
export function ButtonTime({ children }: { children: ReactNode }) {
  return <span className={styles.time}>{children}</span>;
}
