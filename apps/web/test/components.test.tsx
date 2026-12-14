import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FilterChip } from "@/components/ui/Chip";
import { LessonRow } from "@/components/ui/LessonRow";
import { Level } from "@/components/ui/Level";
import { Progress } from "@/components/ui/Progress";
import { SegmentRibbon, SpanRibbon } from "@/components/ui/Ribbon";
import { SearchField } from "@/components/ui/SearchField";
import { streamName } from "@/components/ui/SectionCard";
import { setShortcutEnabled, shortcutEnabled } from "@/lib/shortcuts";
import { router } from "./helpers/navigation";

const push = router.push;

describe("SegmentRibbon", () => {
  it("names every segment in words, with its state", () => {
    render(
      <SegmentRibbon
        duration={1000}
        segments={[
          { id: "a", start: 0, end: 300, title: "Plan for the day", state: "watched", href: "/s/a" },
          { id: "b", start: 300, end: 600, title: "Too many clients", state: "now", href: "/s/b" },
          { id: "c", start: 600, end: 1000, title: "Wrap-up", state: "unwatched", href: "/s/c" },
        ]}
      />,
    );
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("aria-label"))).toEqual([
      "Section 1, 0:00, Plan for the day, watched",
      "Section 2, 5:00, Too many clients, playing now",
      "Section 3, 10:00, Wrap-up, not watched",
    ]);
    expect(links[1]?.getAttribute("aria-current")).toBe("true");
  });

  it("leaves uncovered stretches as track and plays a segment without a link", async () => {
    const onPlay = vi.fn();
    const { container } = render(
      <SegmentRibbon
        duration={1000}
        onPlay={onPlay}
        segments={[
          { id: "a", start: 200, end: 300, title: "First", state: "unwatched" },
          { id: "b", start: 600, end: 700, title: "Second", state: "now" },
        ]}
      />,
    );
    // Before, between and after the two segments.
    expect(container.querySelectorAll("li[aria-hidden=true]")).toHaveLength(3);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Section 1, 3:20, First, not watched",
      "Section 2, 10:00, Second, playing now",
    ]);
    await userEvent.click(buttons[0]!);
    expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });
});

describe("SpanRibbon", () => {
  it("gives the range as text", () => {
    render(<SpanRibbon duration={30083} start={8070} end={8590} />);
    expect(screen.getByText("2:14:30 - 2:23:10 of 8:21:23")).toBeTruthy();
  });
});

describe("LessonRow", () => {
  it("carries its state as words, not colour alone", () => {
    render(<LessonRow state="unavailable" title="A roles table" meta="Video no longer public" />);
    expect(screen.getByText("Unavailable")).toBeTruthy();
    expect(screen.getByText("Video no longer public")).toBeTruthy();
  });

  it("does not link an unavailable lesson", () => {
    render(<LessonRow state="unavailable" title="A roles table" href="/lessons/9" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("tags the lesson up next", () => {
    render(<LessonRow state="next" title="Too many clients" href="/lessons/6" />);
    expect(screen.getAllByText("Up next").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Too many clients" })).toBeTruthy();
  });
});

describe("FilterChip", () => {
  it("is a toggle button", async () => {
    const onClick = vi.fn();
    render(
      <FilterChip selected onClick={onClick}>
        Intermediate
      </FilterChip>,
    );
    const button = screen.getByRole("button", { name: "Intermediate" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("Level and Progress", () => {
  it("says the level in words", () => {
    render(<Level level="advanced" showWord={false} />);
    expect(screen.getByText("Advanced")).toBeTruthy();
  });

  it("gives progress as a count", () => {
    render(<Progress done={5} total={13} />);
    const bar = screen.getByRole("progressbar", { name: "Course progress" });
    expect(bar.getAttribute("aria-valuetext")).toBe("5 of 13 done");
  });
});

describe("SearchField", () => {
  it("goes to the search page with the query", async () => {
    render(<SearchField variant="hero" />);
    await userEvent.type(screen.getByRole("searchbox"), "postgres connections{Enter}");
    expect(push).toHaveBeenCalledWith("/search?q=postgres%20connections");
  });

  it("ignores an empty query", async () => {
    render(<SearchField variant="hero" />);
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(push).not.toHaveBeenCalled();
  });

  it("focuses on the / shortcut", async () => {
    render(<SearchField shortcut />);
    await userEvent.keyboard("/");
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
  });

  it("gives the shortcut to one field only, the latest", async () => {
    render(
      <>
        <SearchField shortcut defaultValue="first" />
        <SearchField defaultValue="no shortcut" />
        <SearchField shortcut defaultValue="latest" />
      </>,
    );
    await userEvent.keyboard("/");
    expect((document.activeElement as HTMLInputElement).value).toBe("latest");
  });

  it("leaves / alone while typing elsewhere, or once turned off", async () => {
    render(
      <>
        <input aria-label="Notes" />
        <SearchField shortcut />
      </>,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), "a/b");
    expect((screen.getByRole("textbox", { name: "Notes" }) as HTMLInputElement).value).toBe("a/b");

    setShortcutEnabled(false);
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("/");
    expect(document.activeElement).toBe(document.body);
    setShortcutEnabled(true);
  });

  it("turns the shortcut off and on again with storage blocked", async () => {
    const blocked = () => {
      throw new DOMException("denied", "SecurityError");
    };
    const spies = [
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked),
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked),
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked),
    ];
    render(<SearchField shortcut />);
    setShortcutEnabled(false);
    expect(shortcutEnabled()).toBe(false);
    await userEvent.keyboard("/");
    expect(document.activeElement).toBe(document.body);
    setShortcutEnabled(true);
    expect(shortcutEnabled()).toBe(true);
    await userEvent.keyboard("/");
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
    spies.forEach((s) => s.mockRestore());
  });
});

describe("streamName", () => {
  it("drops the model suffix", () => {
    expect(streamName("Vibe coding an app like a senior engineer | GPT Astra + Opus 5.5 🔴 LIVE")).toBe(
      "Vibe coding an app like a senior engineer",
    );
  });
});
