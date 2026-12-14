import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { router } from "./helpers/navigation";

// `pnpm check` runs every package's tests at once; the 1s default is too
// tight for a findBy under that load.
configure({ asyncUtilTimeout: 5_000 });

vi.mock("next/navigation", () => import("./helpers/navigation"));

// next/font is compiled by Next; outside it a font is only its class names.
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

// jsdom has no media queries; screens ask whether they are phone width
// (components/ui/SearchField.tsx). Tests run as a wide window.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

afterEach(() => {
  cleanup();
  router.replace.mockClear();
  router.push.mockClear();
});
