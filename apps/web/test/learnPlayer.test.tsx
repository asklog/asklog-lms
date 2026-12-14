import { act, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Learn } from "@/components/Learn";
import { api } from "@/lib/api";
import { retireProgressWriter } from "@/lib/progressWriter";
import type { ViewerState } from "@/lib/viewer";
import { loadYouTube } from "@/lib/youtube";
import { router } from "./helpers/navigation";
import { FakePlayer, STATE, fakeYT } from "./helpers/youtube";

vi.mock("@/lib/youtube", () => ({ loadYouTube: vi.fn() }));
const session = vi.hoisted(() => ({ current: { status: "loading" } as ViewerState }));
vi.mock("@/lib/viewer", () => ({ useViewer: () => session.current }));

const learnerA: ViewerState = { status: "signed-in", viewer: { id: "a", name: "A" } };
const learnerB: ViewerState = { status: "signed-in", viewer: { id: "b", name: "B" } };
// Lesson 6 plays 3:02:15 to 3:11:50 of its stream; the sample learner saved 3:04:02.
const LESSON_END = 3 * 3600 + 11 * 60 + 50;

/** A promise the test settles by hand. */
function later<T>() {
  let settle!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
}

beforeEach(() => {
  retireProgressWriter();
  FakePlayer.made = [];
  vi.mocked(loadYouTube).mockResolvedValue(fakeYT);
  router.push.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  session.current = { status: "loading" };
});

async function open(url: string) {
  window.history.replaceState(null, "", url);
  const page = render(<Learn />);
  await screen.findByRole("heading", { level: 1 });
  await act(async () => undefined);
  return page;
}

const lesson6 = "/learn?course=postgres-in-production&lesson=lesson-6";

describe("Learn, a course video", () => {
  it("names the stream it was cut from as the home page does", async () => {
    session.current = learnerA;
    await open("/learn?course=postgres-in-production&lesson=lesson-1");
    const cut = screen.getByRole("heading", { name: "Where this was cut from" }).closest("section")!;
    expect(within(cut).getByText("Stream, 23 Oct · GPT Astra + Opus 5.5")).toBeTruthy();
    expect(cut.textContent).not.toMatch(/LIVE/);
  });
});

describe("Learn, a section on its own", () => {
  it("names its stream as the home page does, by date and models", async () => {
    session.current = { status: "signed-out" };
    await open("/learn?section=oct23-serverless");
    const stream = screen.getAllByRole("link", { name: "Stream, 23 Oct · GPT Astra + Opus 5.5" });
    expect(stream.length).toBeGreaterThan(0);
    expect(stream.some((a) => a.getAttribute("href")?.startsWith("https://www.youtube.com/watch?v=pBhwsd6CHpM"))).toBe(true);
    // Not the channel's YouTube title, which every stream shares.
    expect(screen.queryByText(/🔴|LIVE/)).toBeNull();
  });

  it("keeps an uploaded video's own title", async () => {
    session.current = { status: "signed-out" };
    const section = (await api.section("oct23-serverless"))!;
    const upload = { ...section.video, kind: "upload" as const, title: "Postgres indexes | Five examples", publishedAt: "2026-12-02T10:00:00Z" };
    vi.spyOn(api, "section").mockResolvedValue({ ...section, video: upload });
    await open("/learn?section=oct23-serverless");
    expect(screen.getAllByRole("link", { name: "Postgres indexes | Five examples" }).length).toBeGreaterThan(0);
    // The phone's back bar names it too, with its date.
    expect(within(screen.getByRole("navigation", { name: "Back" })).getByText("Postgres indexes | Five examples · 2 Dec")).toBeTruthy();
    expect(screen.queryByText(/Stream, 2 Dec · Five examples/)).toBeNull();
  });

  it("plays for a signed-out visitor, whatever the extras do", async () => {
    session.current = { status: "signed-out" };
    vi.spyOn(api, "watched").mockRejectedValue(new Error("down"));
    vi.spyOn(api, "topic").mockRejectedValue(new Error("down"));
    vi.spyOn(api, "stream").mockRejectedValue(new Error("down"));
    await open("/learn?section=oct23-serverless");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Why serverless runs Postgres out of connections");
    expect(FakePlayer.made).toHaveLength(1);
    // Without the stream's list, the sections next to it still show.
    const stream = screen.getByRole("region", { name: /In this stream/ });
    expect(within(stream).getAllByRole("link").map((a) => a.textContent)).toEqual([
      expect.stringContaining("Why I skip AWS managed services"),
      expect.stringContaining("Why serverless runs Postgres out of connections"),
      expect.stringContaining("pgBouncer in front of Postgres, on the VPS"),
    ]);
  });
});

describe("Learn, a section on its own, before its extras", () => {
  it("starts playing on the section's answer, while the stream and watched list are still on their way", async () => {
    session.current = { status: "signed-out" };
    vi.spyOn(api, "watched").mockReturnValue(new Promise(() => undefined));
    vi.spyOn(api, "stream").mockReturnValue(new Promise(() => undefined));
    await open("/learn?section=oct23-serverless");
    expect(FakePlayer.made).toHaveLength(1);
    expect(screen.getByRole("region", { name: /In this stream/ })).toBeTruthy();
  });

  it("never saves a place for a section on its own", async () => {
    session.current = learnerA;
    const save = vi.spyOn(api, "saveLessonPosition");
    await open("/learn?section=oct23-serverless");
    const player = FakePlayer.last();
    for (const ahead of [15, 30, 45]) act(() => player.emit(STATE.PAUSED, player.time + ahead));
    expect(save).not.toHaveBeenCalled();
  });
});

describe("Learn, a course lesson", () => {
  it("keeps a shared moment through sign-in", async () => {
    session.current = { status: "signed-out" };
    window.history.replaceState(null, "", `${lesson6}&t=11100`);
    render(<Learn />);
    const signIn = await screen.findByRole("link", { name: "Sign in" });
    expect(new URL(signIn.getAttribute("href")!, "https://x.test").searchParams.get("next")).toBe(`${lesson6}&t=11100`);
  });

  it("plays the next lesson only once the end is saved as done, with a retry when it is not", async () => {
    session.current = learnerA;
    const saves = [later<boolean>(), later<boolean>()];
    const mark = vi.spyOn(api, "markLesson").mockImplementation(() => saves[mark.mock.calls.length - 1]!.promise);
    await open(lesson6);

    act(() => FakePlayer.last().emit(STATE.PAUSED, LESSON_END));
    // A status, not a way on: the next lesson is offered once the save is in.
    expect(screen.getByText("Saving your progress…").getAttribute("role")).toBe("status");
    expect(screen.queryByRole("link", { name: /Play next|Saving/ })).toBeNull();

    await act(async () => saves[0]!.fail(new Error("down")));
    expect(screen.getByText(/Could not save that this lesson is done/)).toBeTruthy();
    expect(screen.queryByText(/Play next in/)).toBeNull();

    await act(async () => screen.getByRole("button", { name: "Try again" }).click());
    await act(async () => saves[1]!.settle(true));
    expect(screen.getByText("Play next in 3")).toBeTruthy();
    expect(mark).toHaveBeenCalledTimes(2);
  });

  it("drops a Mark done answer that comes back for an earlier learner", async () => {
    session.current = learnerA;
    const save = later<boolean>();
    vi.spyOn(api, "markLesson").mockReturnValue(save.promise);
    const page = await open(lesson6);
    act(() => screen.getByRole("button", { name: "Mark done" }).click());

    session.current = learnerB;
    page.rerender(<Learn />);
    await screen.findByRole("heading", { level: 1 });
    await act(async () => save.settle(true));
    expect(screen.getByRole("navigation", { name: "Course" }).textContent).toContain("5 / 13 done");
  });

  it("saves the place one request at a time, every ten seconds of play", async () => {
    session.current = learnerA;
    const saves = [later<void>(), later<void>()];
    const save = vi.spyOn(api, "saveLessonPosition").mockImplementation(() => saves[save.mock.calls.length - 1]!.promise);
    await open(lesson6);
    const player = FakePlayer.last();
    const start = player.time;

    act(() => player.emit(STATE.PAUSED, start + 15));
    await act(async () => undefined);
    act(() => player.emit(STATE.PAUSED, start + 30));
    await act(async () => undefined);
    // The newer place waits for the first answer.
    expect(save.mock.calls.map(([id, at]) => [id, at])).toEqual([["lesson-6", start + 15]]);

    await act(async () => saves[0]!.fail(new Error("down")));
    await act(async () => undefined);
    expect(save.mock.calls.map(([id, at]) => [id, at])).toEqual([
      ["lesson-6", start + 15],
      ["lesson-6", start + 30],
    ]);
    // Not on every tick: the next place goes ten seconds of play later.
    act(() => player.emit(STATE.PAUSED, start + 31));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("keeps the previous lesson's save ahead of the next lesson's", async () => {
    session.current = learnerA;
    const first = later<void>();
    const save = vi.spyOn(api, "saveLessonPosition").mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    const page = await open(lesson6);
    act(() => FakePlayer.last().emit(STATE.PAUSED, FakePlayer.last().time + 15));

    window.history.replaceState(null, "", "/learn?course=postgres-in-production&lesson=lesson-7");
    page.rerender(<Learn />);
    await screen.findByRole("heading", { level: 1, name: /RLS or your own RBAC/ });
    await act(async () => undefined);
    const next = FakePlayer.last();
    act(() => next.emit(STATE.PAUSED, next.time + 15));
    expect(save.mock.calls.map(([id]) => id)).toEqual(["lesson-6"]);

    await act(async () => first.settle());
    expect(save.mock.calls.map(([id]) => id)).toEqual(["lesson-6", "lesson-7"]);
  });

  it("stays when the learner chooses Keep watching, even while done is saving", async () => {
    session.current = learnerA;
    const saved = later<boolean>();
    vi.spyOn(api, "markLesson").mockReturnValue(saved.promise);
    await open(lesson6);
    act(() => FakePlayer.last().emit(STATE.PAUSED, LESSON_END));
    act(() => screen.getByRole("button", { name: "Keep watching the stream" }).click());

    vi.useFakeTimers();
    try {
      await act(async () => saved.settle(true));
      act(() => vi.advanceTimersByTime(5000));
      expect(router.push).not.toHaveBeenCalled();
      expect(screen.queryByText(/Play next/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the order when the learner leaves the player and comes back", async () => {
    session.current = learnerA;
    const first = later<void>();
    vi.spyOn(api, "saveLessonPosition").mockReturnValueOnce(first.promise);
    const mark = vi.spyOn(api, "markLesson").mockResolvedValue(true);
    const page = await open(lesson6);
    act(() => FakePlayer.last().emit(STATE.PAUSED, FakePlayer.last().time + 15));
    await act(async () => undefined);
    page.unmount();

    await open("/learn?course=postgres-in-production&lesson=lesson-7");
    act(() => screen.getByRole("button", { name: "Mark done" }).click());
    await act(async () => undefined);
    // Lesson 6's place is still on its way: lesson 7's mark waits for it.
    expect(mark).not.toHaveBeenCalled();
    await act(async () => first.settle());
    expect(mark).toHaveBeenCalledWith("lesson-7", true);
  });

  it("saves in Strict Mode, where effects run twice", async () => {
    session.current = learnerA;
    const mark = vi.spyOn(api, "markLesson").mockResolvedValue(true);
    const save = vi.spyOn(api, "saveLessonPosition").mockResolvedValue(undefined);
    window.history.replaceState(null, "", lesson6);
    render(
      <StrictMode>
        <Learn />
      </StrictMode>,
    );
    await screen.findByRole("heading", { level: 1 });
    await act(async () => undefined);
    act(() => FakePlayer.last().emit(STATE.PAUSED, FakePlayer.last().time + 15));
    await act(async () => screen.getByRole("button", { name: "Mark done" }).click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith("lesson-6", true);
    expect(screen.getByRole("navigation", { name: "Course" }).textContent).toContain("6 / 13 done");
  });

  it("shows a fresh load's progress, not an earlier change, after coming back to a lesson", async () => {
    session.current = learnerA;
    vi.spyOn(api, "markLesson").mockResolvedValue(true);
    const page = await open(lesson6);
    await act(async () => screen.getByRole("button", { name: "Mark done" }).click());
    expect(screen.getByRole("navigation", { name: "Course" }).textContent).toContain("6 / 13 done");

    window.history.replaceState(null, "", "/learn?course=postgres-in-production&lesson=lesson-7");
    page.rerender(<Learn />);
    await screen.findByRole("heading", { level: 1, name: /RLS or your own RBAC/ });
    vi.spyOn(api, "courseProgress").mockResolvedValue({ done: [1, 2, 3, 4, 5, 6, 7].map((n) => `lesson-${n}`), resume: null });
    window.history.replaceState(null, "", lesson6);
    page.rerender(<Learn />);
    await screen.findByRole("heading", { level: 1, name: /Too many clients/ });
    await act(async () => undefined);
    expect(screen.getByRole("navigation", { name: "Course" }).textContent).toContain("7 / 13 done");
  });

  it("stays on the lesson when an Undo is still saving as it ends", async () => {
    session.current = learnerA;
    const undo = later<boolean>();
    vi.spyOn(api, "markLesson").mockReturnValue(undo.promise);
    // Lesson 5 is done for the sample learner.
    await open("/learn?course=postgres-in-production&lesson=lesson-5");
    act(() => screen.getByRole("button", { name: /Done · undo/ }).click());
    act(() => FakePlayer.last().emit(STATE.PAUSED, 99_999));

    vi.useFakeTimers();
    try {
      await act(async () => undo.settle(false));
      act(() => vi.advanceTimersByTime(5000));
      expect(router.push).not.toHaveBeenCalled();
      // The next lesson is still offered, but nothing counts down to it.
      expect(screen.queryByText(/Play next in/)).toBeNull();
      expect(screen.getByRole("button", { name: "Mark done" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows done as the api stored it, and goes on only when it is what was asked", async () => {
    session.current = learnerA;
    // The api answers that the lesson is not done (another tab undid it first).
    vi.spyOn(api, "markLesson").mockResolvedValue(false);
    await open(lesson6);
    act(() => FakePlayer.last().emit(STATE.PAUSED, LESSON_END));
    await act(async () => undefined);
    expect(screen.getByRole("navigation", { name: "Course" }).textContent).toContain("5 / 13 done");
    expect(screen.queryByText(/Play next in/)).toBeNull();
    expect(screen.getByText(/Could not save that this lesson is done/)).toBeTruthy();
  });

  it("stops the countdown when the learner presses Undo", async () => {
    session.current = learnerA;
    const mark = vi.spyOn(api, "markLesson").mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await open(lesson6);
    act(() => FakePlayer.last().emit(STATE.PAUSED, LESSON_END));
    await act(async () => undefined);
    expect(screen.getByText("Play next in 3")).toBeTruthy();

    vi.useFakeTimers();
    try {
      await act(async () => screen.getByRole("button", { name: /Done · undo/ }).click());
      act(() => vi.advanceTimersByTime(5000));
      expect(mark).toHaveBeenLastCalledWith("lesson-6", false);
      expect(router.push).not.toHaveBeenCalled();
      expect(screen.queryByText(/Play next in/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("tries the failed Undo again, and stays on the lesson", async () => {
    session.current = learnerA;
    const undo = later<boolean>();
    const mark = vi.spyOn(api, "markLesson").mockReturnValueOnce(undo.promise).mockResolvedValueOnce(false);
    await open("/learn?course=postgres-in-production&lesson=lesson-5");
    act(() => screen.getByRole("button", { name: /Done · undo/ }).click());
    act(() => FakePlayer.last().emit(STATE.PAUSED, 99_999));
    await act(async () => undo.fail(new Error("down")));
    expect(screen.getByRole("alert").textContent).toContain("Could not undo done.");

    vi.useFakeTimers();
    try {
      await act(async () => screen.getByRole("button", { name: "Try again" }).click());
      act(() => vi.advanceTimersByTime(5000));
      expect(mark.mock.calls).toEqual([
        ["lesson-5", false],
        ["lesson-5", false],
      ]);
      expect(router.push).not.toHaveBeenCalled();
      expect(screen.queryByText(/Play next in/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

