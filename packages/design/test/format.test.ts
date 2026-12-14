import { describe, expect, it } from "vitest";
import { formatCount, formatDate, formatLength, formatRange, formatTimecode, highlight } from "../src/index.js";

describe("formatTimecode", () => {
  it.each([
    [0, "0:00"],
    [520, "8:40"],
    [8070, "2:14:30"],
    [30083, "8:21:23"],
    [3600, "1:00:00"],
    [-5, "0:00"],
    [59.9, "0:59"],
  ])("%d s is %s", (s, out) => {
    expect(formatTimecode(s)).toBe(out);
  });

  it("shows the hour inside a long stream", () => {
    expect(formatTimecode(580, { hours: true })).toBe("0:09:40");
    expect(formatTimecode(0, { hours: true })).toBe("0:00:00");
  });

  it("formats a range", () => {
    expect(formatRange(8070, 8590)).toBe("2:14:30 - 2:23:10");
  });
});

describe("formatLength", () => {
  it.each([
    [8700, "2h 25m"],
    [6600, "1h 50m"],
    [3600, "1h"],
    [2880, "48m"],
    [3900, "1h 05m"],
  ])("%d s is %s", (s, out) => {
    expect(formatLength(s)).toBe(out);
  });
});

describe("formatDate", () => {
  it("reads the calendar date, not the local time", () => {
    expect(formatDate("2026-10-23")).toBe("23 Oct 2026");
    expect(formatDate("2026-12-05T23:30:00Z")).toBe("5 Dec 2026");
    expect(formatDate("2026-11-25", { short: true })).toBe("25 Nov");
    expect(formatDate(null)).toBe("");
  });
});

describe("formatCount", () => {
  it.each([
    [950, "950"],
    [1100, "1.1K"],
    [1000, "1K"],
    [12_400, "12K"],
    [2_300_000, "2.3M"],
  ])("%d is %s", (n, out) => {
    expect(formatCount(n)).toBe(out);
  });
});

describe("highlight", () => {
  const marked = (text: string, terms: string[]) =>
    highlight(text, terms)
      .filter((p) => p.match)
      .map((p) => p.text);

  it("marks whole words that start with a term, in any case", () => {
    expect(marked("Every request opens a new connection, and Postgres only has so many", ["connection", "postgres"])).toEqual([
      "connection",
      "Postgres",
    ]);
    expect(marked("connections it never gives back", ["connection"])).toEqual(["connections"]);
  });

  it("does not match inside a word", () => {
    expect(marked("reconnection", ["connection"])).toEqual([]);
  });

  it("keeps the text whole", () => {
    const text = "the pool is opening connections (all of them)";
    expect(
      highlight(text, ["connection", "(all"])
        .map((p) => p.text)
        .join(""),
    ).toBe(text);
  });

  it("returns the text unmarked without terms", () => {
    expect(highlight("plain", [" "])).toEqual([{ text: "plain", match: false }]);
  });
});
