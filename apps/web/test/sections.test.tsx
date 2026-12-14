import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SectionCard } from "@/components/ui/SectionCard";
import { sectionEnd, sectionLength, sectionRange } from "@/lib/sections";
import type { Section } from "@/lib/types";

const video = {
  id: "v",
  externalId: "pBhwsd6CHpM",
  title: "Vibe coding an app like a senior engineer | Opus 5.5 🔴 LIVE",
  kind: "live" as const,
  publishedAt: "2026-10-23",
  durationSeconds: 30083 as number | null,
};

const section = (over: Partial<Section> = {}): Section => ({
  id: "s",
  video,
  startSeconds: 8070,
  endSeconds: 8590,
  title: "Why serverless runs Postgres out of connections",
  level: "intermediate",
  topics: [],
  ...over,
});

describe("unknown lengths", () => {
  it("runs the last chapter to the end of its video", () => {
    const last = section({ endSeconds: null });
    expect(sectionEnd(last)).toBe(30083);
    expect(sectionLength(last)).toBe(30083 - 8070);
    expect(sectionRange(last)).toBe("2:14:30 - 8:21:23");
  });

  it("says only where it starts when nothing gives its end", () => {
    const unknown = section({ endSeconds: null, video: { ...video, durationSeconds: null } });
    expect(sectionEnd(unknown)).toBeNull();
    expect(sectionLength(unknown)).toBeNull();
    expect(sectionRange(unknown)).toBe("from 2:14:30");
  });

  it("draws no 0:00 and no ribbon for a video of unknown length", () => {
    const { container } = render(
      <SectionCard
        section={section({ endSeconds: null, video: { ...video, durationSeconds: null } })}
        href="/learn?section=s"
        streamHref="https://www.youtube.com/watch?v=pBhwsd6CHpM"
        topicHref={(slug) => `/topic?slug=${slug}`}
      />,
    );
    expect(container.textContent).not.toContain("0:00");
    expect(screen.getAllByText("from 2:14:30").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /Play from 2:14:30/ })).toBeTruthy();
  });
});
