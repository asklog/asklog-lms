export * from "./format.js";

/**
 * The "Timecode" palette (docs/design.md, "Colour tokens"). Same names in
 * both themes. Amber means "the moment", teal means progress and done;
 * everything else is paper and ink.
 */
export const light = {
  /** Page ground. */
  bg: "#F6F5F1",
  /** Cards, header. */
  surface: "#FFFFFF",
  /** Chips, inputs, ribbon track. */
  surface2: "#EEECE5",
  /** Borders and dividers; decoration only, never a state. */
  line: "#E2DFD7",
  /** Outlined controls that carry a text label. */
  lineStrong: "#C8C4B9",
  text: "#16181B",
  text2: "#54585E",
  /** Meta, captions, hollow ribbon and ring outlines. */
  text3: "#65686D",
  /** The moment: section span, play-from fill. */
  amber: "#F2A93B",
  /** Matched words, the current row. */
  amberSoft: "#FBEACB",
  /** Amber text on the ground. */
  amberInk: "#8A5300",
  onAmber: "#1C1305",
  /** Progress, done, watched. */
  teal: "#0E7C7B",
  /** Teal under the pointer: further from on-teal, never closer. */
  tealHover: "#0A6766",
  tealSoft: "#D6EDEA",
  onTeal: "#FFFFFF",
  /** Errors only. */
  danger: "#B43A26",
  dangerSoft: "#F7E0DA",
  /** Commit buttons (start, sign in). */
  ink: "#16181B",
  onInk: "#F6F5F1",
  /** Behind a thumbnail while it loads. */
  thumb: "#1A1E22",
  /** The logo's tile and progress track: an ink tile on light grounds, a paper one on dark. */
  markTile: "#16181B",
  markTrack: "#2A2F34",
};

export const dark: typeof light = {
  bg: "#0F1113",
  surface: "#171A1D",
  surface2: "#1F2327",
  line: "#2A2F34",
  lineStrong: "#3A4046",
  text: "#ECEDE9",
  text2: "#A5AAAE",
  text3: "#959CA1",
  amber: "#F4B24C",
  amberSoft: "#3A2D14",
  amberInk: "#F4B24C",
  onAmber: "#1C1305",
  teal: "#3DB5AE",
  tealHover: "#5CC3BD",
  tealSoft: "#15302E",
  onTeal: "#0F1113",
  danger: "#F07A63",
  dangerSoft: "#3A1D17",
  ink: "#ECEDE9",
  onInk: "#0F1113",
  thumb: "#0A0C0E",
  markTile: "#F6F5F1",
  markTrack: "#E2DFD7",
};

export type Colors = typeof light;

/** A theme chosen in this browser, or the system's. */
export type Appearance = "system" | "light" | "dark";

/** Spacing on a 4 px base. */
export const spacing = [4, 8, 12, 16, 24, 32, 48, 64] as const;

/** 6 for chips, 10 for inputs, buttons and thumbnails, 14 for cards. */
export const radius = { sm: 6, md: 10, lg: 14 } as const;

/** Every interactive element has a target at least this big, in px. */
export const HIT_TARGET = 44;

export const fonts = {
  display: "Space Grotesk",
  body: "Inter",
  mono: "JetBrains Mono",
} as const;

/** Size and line height in px, by role (docs/design.md, "Type"). */
export const typeScale = {
  display: { font: "display", weight: 600, size: 56, line: 60, tracking: -0.02 },
  h1: { font: "display", weight: 600, size: 40, line: 44, tracking: -0.01 },
  h2: { font: "display", weight: 600, size: 28, line: 34, tracking: 0 },
  h3: { font: "display", weight: 600, size: 20, line: 26, tracking: 0 },
  body: { font: "body", weight: 400, size: 16, line: 24, tracking: 0 },
  small: { font: "body", weight: 400, size: 14, line: 20, tracking: 0 },
  mono: { font: "mono", weight: 500, size: 13, line: 18, tracking: 0 },
} as const satisfies Record<
  string,
  { font: keyof typeof fonts; weight: number; size: number; line: number; tracking: number }
>;

/**
 * Relative luminance of a #RRGGBB colour (WCAG 2.2).
 */
export function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = (hex.slice(1).match(/../g) ?? [])
    .map((x) => parseInt(x, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

/** The WCAG contrast ratio between two #RRGGBB colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
