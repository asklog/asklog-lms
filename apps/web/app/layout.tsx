import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { dark, light } from "@asklog-lms/design";
import { SiteHeader } from "@/components/site/SiteHeader";
import { TabBar } from "@/components/site/TabBar";
import { APPEARANCE_SCRIPT } from "@/lib/appearanceScript";
import { pageMetadata } from "@/lib/pageMetadata";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import { themeCss } from "@/lib/themeCss";
import "./globals.css";

// Latin subsets of the variable fonts, from @fontsource-variable, under the
// OFL licenses next to them.
const displayFont = localFont({
  src: "./fonts/SpaceGrotesk.woff2",
  variable: "--font-display",
  weight: "300 700",
  display: "swap",
});
const bodyFont = localFont({
  src: "./fonts/Inter.woff2",
  variable: "--font-body",
  weight: "100 900",
  display: "swap",
});
const monoFont = localFont({
  src: "./fonts/JetBrainsMono.woff2",
  variable: "--font-mono",
  weight: "100 800",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // Each page names its own address (canonical, og:url); none is inherited.
  ...pageMetadata({}),
  title: { default: SITE_NAME, template: `%s · ${SITE_NAME}` },
  applicationName: SITE_NAME,
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: light.surface },
    { media: "(prefers-color-scheme: dark)", color: dark.surface },
  ],
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${displayFont.variable} ${bodyFont.variable} ${monoFont.variable}`}
      suppressHydrationWarning
    >
      <head>
        <style dangerouslySetInnerHTML={{ __html: themeCss() }} />
        {/*
          Parsed and run before the first paint, apart from Next's own
          scripts, so a theme chosen in this browser never flashes the
          system's first.
        */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
      </head>
      <body>
        <SiteHeader />
        {children}
        <TabBar />
      </body>
    </html>
  );
}
