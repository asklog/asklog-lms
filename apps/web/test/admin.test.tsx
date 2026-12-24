import type { AdminCourse, AdminTopic } from "@asklog-lms/contracts";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminGate } from "@/components/admin/AdminGate";
import { slugify } from "@/components/admin/CourseList";
import { CourseEditor, toDraft, toOutline } from "@/components/admin/CourseEditor";
import { Overview } from "@/components/admin/Overview";
import { TopicReview } from "@/components/admin/TopicReview";
import { TabBar } from "@/components/site/TabBar";
import { VideoReview } from "@/components/admin/VideoReview";
import type { Session, SessionUser } from "@/lib/auth";
import { AdminError, adminCall } from "@/lib/admin";

vi.mock("@/lib/site", async (original) => ({
  ...(await original<typeof import("@/lib/site")>()),
  SAMPLE_DATA: false,
}));

vi.mock("@/lib/admin", async (original) => ({
  ...(await original<typeof import("@/lib/admin")>()),
  adminCall: vi.fn(),
}));

let session: Session;
const refetch = vi.fn(async () => {});
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  useSession: () => session,
  authClient: { useSession: () => ({ refetch }) },
}));

const call = vi.mocked(adminCall);

beforeEach(() => {
  call.mockReset();
  window.history.replaceState(null, "", "/admin");
  session = { status: "signed-in", user: { id: "subham" } as SessionUser };
});

const topic: AdminTopic = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "pgbouncer",
  name: "PgBouncer",
  aliases: [],
  description: null,
  categoryId: null,
  categoryName: null,
  status: "proposed",
  proposedBy: "claude",
  proposedAt: "2026-12-06T10:00:00.000Z",
  note: null,
  updatedAt: "2026-12-06T10:00:00.000Z",
  sections: [
    {
      sectionId: "22222222-2222-4222-8222-222222222222",
      sectionTitle: "Too many clients",
      startSeconds: 8070,
      endSeconds: 8590,
      videoId: "33333333-3333-4333-8333-333333333333",
      videoTitle: "Stream 1",
      status: "proposed",
      proposedBy: "claude",
      note: null,
    },
  ],
};

it("labels the Overview draft count for the video courses tab it opens", async () => {
  call.mockImplementation(async (fn) => {
    if (fn === "topics") return { topics: [], page: { hasMore: false } };
    if (fn === "videos") return { videos: [], page: { hasMore: false }, flaggedCount: 0 };
    if (fn === "courses") return { courses: [{ status: "published", unavailableCount: 0 }] };
    if (fn === "ingest") return { lastSuccessAt: null, overdue: false, lastError: null };
    throw new Error(`Unexpected request: ${fn}`);
  });
  render(<Overview />);
  const drafts = await screen.findByRole("link", { name: /Video course drafts/ });
  expect(within(drafts).getByText("0")).toBeTruthy();
  expect(drafts.getAttribute("href")).toBe("/admin/courses");
});

describe("AdminGate", () => {
  it("removes the page on sign-out and keeps the full return address", async () => {
    window.history.replaceState(null, "", "/admin/videos?filter=unconfirmed");
    call.mockResolvedValue({ id: "subham", role: "admin" });
    const view = render(<AdminGate>secret admin</AdminGate>);
    await screen.findByText("secret admin");
    session = { status: "signed-out" };
    view.rerender(<AdminGate>secret admin</AdminGate>);
    expect(screen.queryByText("secret admin")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      "/sign-in?next=%2Fadmin%2Fvideos%3Ffilter%3Dunconfirmed",
    );
    expect(call).toHaveBeenCalledOnce();
  });

  it("never reuses the previous account's authorization", async () => {
    call.mockResolvedValue({ id: "subham", role: "admin" });
    const view = render(<AdminGate>secret admin</AdminGate>);
    await screen.findByText("secret admin");
    session = { status: "signed-in", user: { id: "another" } as SessionUser };
    view.rerender(<AdminGate>secret admin</AdminGate>);
    expect(screen.queryByText("secret admin")).toBeNull();
    await screen.findByText("This area is for the streamer only");
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("waits for sign-in and retries failures without mounting the page", async () => {
    session = { status: "loading" };
    const view = render(<AdminGate>secret admin</AdminGate>);
    expect(screen.getByRole("status").textContent).toContain("Checking your account");
    const retry = vi.fn();
    session = { status: "unknown", retry };
    view.rerender(<AdminGate>secret admin</AdminGate>);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(call).not.toHaveBeenCalled();
    expect(screen.queryByText("secret admin")).toBeNull();
  });

  it("refreshes a stale session before offering sign-in with the full return address", async () => {
    window.history.replaceState(null, "", "/admin/course?id=abc");
    call.mockRejectedValue(new AdminError("UNAUTHENTICATED", "Sign in to do this."));
    const view = render(<AdminGate>secret admin</AdminGate>);
    await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByText("secret admin")).toBeNull();
    session = { status: "signed-out" };
    view.rerender(<AdminGate>secret admin</AdminGate>);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      "/sign-in?next=%2Fadmin%2Fcourse%3Fid%3Dabc",
    );
  });

  it("rechecks access and clears the page when a later call is refused", async () => {
    const actual = await vi.importActual<typeof import("@/lib/admin")>("@/lib/admin");
    call.mockResolvedValueOnce({ id: "subham", role: "admin" })
      .mockRejectedValueOnce(new AdminError("FORBIDDEN", "Only an admin can do this."));
    render(<AdminGate>secret admin</AdminGate>);
    await screen.findByText("secret admin");
    const response = Response.json({ status: "error", errorCode: "FORBIDDEN", errorMessage: "Access denied" });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(response);
    try {
      await act(async () => {
        await expect(actual.adminCall("topics")).rejects.toMatchObject({ code: "FORBIDDEN" });
      });
      expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/admin\/topics$/), expect.objectContaining({ credentials: "include" }));
      await screen.findByText("This area is for the streamer only");
      expect(screen.queryByText("secret admin")).toBeNull();
    } finally {
      fetch.mockRestore();
    }
  });

  it("keeps the learner tabs off admin pages only", () => {
    const view = render(<TabBar />);
    expect(screen.queryByRole("navigation")).toBeNull();
    window.history.replaceState(null, "", "/admin/courses");
    view.rerender(<TabBar />);
    expect(screen.queryByRole("navigation")).toBeNull();
    window.history.replaceState(null, "", "/courses");
    view.rerender(<TabBar />);
    expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
  });

  it("refuses a signed-in learner", async () => {
    call.mockRejectedValue(new AdminError("FORBIDDEN", "Only an admin can do this."));
    render(<AdminGate>secret admin</AdminGate>);
    expect(await screen.findByRole("heading", { name: "This area is for the streamer only" })).toBeTruthy();
    expect(screen.queryByText("secret admin")).toBeNull();
  });

  it("shows the admin to the admin", async () => {
    call.mockResolvedValue({ id: "subham", role: "admin" });
    render(<AdminGate>secret admin</AdminGate>);
    expect(await screen.findByText("secret admin")).toBeTruthy();
    expect(call).toHaveBeenCalledWith("session");
  });
});

describe("Overview", () => {
  it.each([
    { lastSuccessAt: "2026-12-20T21:31:00.000Z", overdue: true, lastError: "Empty public listing", says: /since 20 Dec 2026.*Empty public listing/ },
    { lastSuccessAt: null, overdue: true, lastError: null, says: /has not succeeded yet/ },
    { lastSuccessAt: "2026-12-24T21:31:00.000Z", overdue: false, lastError: "feed down", says: null },
  ])("warns only while the nightly video check is overdue ($overdue, $lastError)", async ({ says, ...ingest }) => {
    const page = { hasMore: false };
    call.mockImplementation(async (fn: string) => (
      { topics: { topics: [], page }, videos: { videos: [], flaggedCount: 0, page }, courses: { courses: [] }, ingest }[fn]
    ));
    render(<Overview />);
    await screen.findByText("Topics to review");
    if (says) expect(screen.getByRole("alert").textContent).toMatch(says);
    else expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("TopicReview", () => {
  it("shows what approving publishes, and counts the tags waiting on an approved topic", async () => {
    const generated = { ...topic, slug: "generated-path", description: "Written by an agent.", categoryName: "Databases" };
    call.mockResolvedValueOnce({ topics: [generated, { ...topic, id: "next", name: "k3s", status: "approved" }], page: { hasMore: false } });
    render(<TopicReview />);
    const card = await screen.findByRole("article", { name: "PgBouncer" });
    expect(within(card).getByText("/topic?slug=generated-path · Category: Databases")).toBeTruthy();
    expect(within(card).getByText("Written by an agent.")).toBeTruthy();
    const other = screen.getByRole("article", { name: "k3s" });
    expect(within(other).getByText(/1 section · 1 to review/)).toBeTruthy();
    expect(within(other).getByText(/No category/)).toBeTruthy();
    expect(within(other).getByText("No description.")).toBeTruthy();
  });

  it("keeps a decision on screen once the api answers it", async () => {
    call.mockImplementation(async (fn: string) => {
      if (fn === "topics") return { topics: [topic], page: { limit: 50, offset: 0, hasMore: false } };
      if (fn === "topic-update") return { ...topic, status: "approved" };
      throw new Error(`unexpected ${fn}`);
    });
    render(<TopicReview />);
    const card = await screen.findByRole("article", { name: "PgBouncer" });
    await userEvent.click(within(card).getByRole("button", { name: "Approve" }));
    expect(await within(card).findByText("Approved")).toBeTruthy();
    // A re-render must not put the loaded list back over the change.
    await userEvent.click(within(card).getByRole("button", { name: "Rename" }));
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(within(card).getByText("Approved")).toBeTruthy();
    expect(call).toHaveBeenCalledWith("topic-update", { topicId: topic.id, expectedName: "PgBouncer", status: "approved" });
  });

  it("keeps the active filter and pages after the last fetched topic even when approved", async () => {
    const nextCursor = { id: topic.id, proposedAt: topic.proposedAt, createdAt: topic.updatedAt };
    call.mockResolvedValueOnce({ topics: [topic], page: { hasMore: true }, nextCursor })
      .mockResolvedValueOnce({ ...topic, status: "approved" })
      .mockResolvedValueOnce({ topics: [{ ...topic, id: "next", name: "Pool size" }], page: { hasMore: false } });
    render(<TopicReview />);
    const card = await screen.findByRole("article", { name: topic.name });
    await userEvent.click(screen.getByRole("button", { name: "To review" }));
    await userEvent.click(within(card).getByRole("button", { name: "Approve" }));
    await within(card).findByText("Approved");
    await userEvent.click(screen.getByRole("button", { name: "Show more topics" }));
    await screen.findByRole("article", { name: "Pool size" });
    expect(call).toHaveBeenLastCalledWith("topics", { status: "proposed", after: nextCursor, limit: 50 });
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it.each(["topic", "section"])("shows the current name when another tab renamed the topic, and decides the %s on it", async (part) => {
    const renamed = { ...topic, name: "Redis eviction" };
    const [fn, label] = part === "topic"
      ? ["topic-update", (name: string) => name && "Approve"] as const
      : ["topic-section-update", (name: string) => `Approve Too many clients under ${name}`] as const;
    call.mockResolvedValueOnce({ topics: [topic], page: { hasMore: false } })
      .mockRejectedValueOnce(new AdminError("CONFLICT", "This topic is now called “Redis eviction”."))
      .mockResolvedValueOnce(renamed)
      .mockResolvedValueOnce(part === "topic" ? { ...renamed, status: "approved" } : { ...topic.sections[0], status: "approved" });
    render(<TopicReview />);
    await userEvent.click(await screen.findByRole("button", { name: label("PgBouncer") }));
    const card = await screen.findByRole("article", { name: "Redis eviction" });
    expect(call).toHaveBeenNthCalledWith(2, fn, expect.objectContaining({
      expectedName: "PgBouncer", ...(part === "section" && { expectedSectionTitle: "Too many clients" }),
    }));
    expect(call).toHaveBeenNthCalledWith(3, "topic", { topicId: topic.id });
    expect(within(card).getByRole("alert").textContent).toContain("Redis eviction");
    expect(within(card).queryByText("Approved")).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: label("Redis eviction") }));
    await within(card).findByText("Approved");
    expect(call).toHaveBeenLastCalledWith(fn, expect.objectContaining({ expectedName: "Redis eviction" }));
  });

  it("shows the api's refusal on the topic", async () => {
    call.mockImplementation(async (fn: string) => {
      if (fn === "topics") return { topics: [topic], page: { limit: 50, offset: 0, hasMore: false } };
      throw new AdminError("CONFLICT", "Another topic that is not rejected already has this name.");
    });
    render(<TopicReview />);
    const card = await screen.findByRole("article", { name: "PgBouncer" });
    await userEvent.click(within(card).getByRole("button", { name: "Reject" }));
    expect((await within(card).findByRole("alert")).textContent).toBe("Another topic that is not rejected already has this name.");
  });

  it("holds the topic's and its sections' decisions while a rename is open, and through a name conflict", async () => {
    call.mockResolvedValueOnce({ topics: [topic], page: { hasMore: false } })
      .mockRejectedValueOnce(new AdminError("CONFLICT", "That name is taken."))
      .mockResolvedValueOnce(topic);
    render(<TopicReview />);
    const card = await screen.findByRole("article", { name: "PgBouncer" });
    const held = () => ["Approve", "Reject", "Approve Too many clients under PgBouncer", "Reject Too many clients under PgBouncer"]
      .map((name) => within(card).getByRole("button", { name }).hasAttribute("disabled"));
    await userEvent.click(within(card).getByRole("button", { name: "Rename" }));
    expect(held()).toEqual([true, true, true, true]);
    await userEvent.clear(within(card).getByLabelText("Topic name"));
    await userEvent.type(within(card).getByLabelText("Topic name"), "Pooling");
    await userEvent.click(within(card).getByRole("button", { name: "Save name" }));
    await within(card).findByText("That name is taken.");
    expect(within(card).getByDisplayValue("Pooling")).toBeTruthy();
    await userEvent.click(within(card).getByRole("button", { name: "Approve Too many clients under PgBouncer" }));
    expect(within(card).getByRole("alert").textContent).toBe("That name is taken.");
    expect(held()).toEqual([true, true, true, true]);
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(within(card).queryByRole("alert")).toBeNull();
    expect(held()).toEqual([false, false, false, false]);
    expect(call).toHaveBeenCalledTimes(3);
  });
});

describe("VideoReview", () => {
  it("links a video's courses to the video editor by ID and the guided editor by slug", async () => {
    call.mockResolvedValueOnce({
      videos: [{
        id: "video", title: "Stream", flaggedAt: null, durationSeconds: null, availability: "available", playbackConfirmedAt: null,
        courses: [
          { id: "regular", title: "Regular", status: "draft", slug: "video-course" },
          { id: "guided", title: "Guided", status: "draft", slug: "guided-course", guided: true },
        ],
      }],
      page: { hasMore: false }, flaggedCount: 0,
    });
    render(<VideoReview />);
    expect((await screen.findByRole("link", { name: "Regular" })).getAttribute("href")).toBe("/admin/course?id=regular");
    expect(screen.getByRole("link", { name: "Guided" }).getAttribute("href")).toBe("/admin/courses?type=guided&slug=guided-course");
  });

  it("resolves the exact flag reviewed, then gets the next flag without skipping or counting twice", async () => {
    const flaggedAt = "2026-12-01T00:00:00.000Z";
    const video = {
      id: "video", title: "Stream", courses: [], flaggedAt, flagResolvedAt: null, durationSeconds: null,
      availability: "unavailable", playbackConfirmedAt: null,
    };
    const nextCursor = { filter: "flagged", at: flaggedAt, id: video.id };
    call.mockResolvedValueOnce({ videos: [video], page: { hasMore: true }, flaggedCount: 2, nextCursor })
      .mockResolvedValueOnce({ ...video, flagResolvedAt: "2026-12-02T00:00:00.000Z", resolution: "Replaced" })
      .mockResolvedValueOnce({ videos: [{ ...video, id: "next", title: "Next stream" }], page: { hasMore: false }, flaggedCount: 1 });
    render(<VideoReview />);
    await userEvent.click(await screen.findByRole("button", { name: /Flagged\s*2/ }));
    await userEvent.type(screen.getByLabelText("How it was resolved"), "Replaced");
    await userEvent.click(screen.getByRole("button", { name: "Resolve" }));
    await screen.findByText("Resolved: Replaced");
    expect(call).toHaveBeenCalledWith("video-resolve", { videoId: "video", flaggedAt, resolution: "Replaced" });
    await userEvent.click(screen.getByRole("button", { name: "Show more videos" }));
    await screen.findByText("Next stream");
    expect(call).toHaveBeenLastCalledWith("videos", { filter: "flagged", after: nextCursor, limit: 50 });
    expect(screen.getByRole("button", { name: /Flagged\s*1/ })).toBeTruthy();
  });
});

describe("retrying a page after a decision", () => {
  it.each(["topics", "videos"] as const)("retries %s at the original cursor even if the decision response was lost", async (list) => {
    const topics = list === "topics";
    const first = topics ? topic : {
      id: "stream", title: "Stream", courses: [], availability: "available", flaggedAt: "2026-12-01T00:00:00.000Z",
      flagResolvedAt: null, durationSeconds: null, playbackConfirmedAt: null,
    };
    const nextCursor = topics
      ? { id: first.id, proposedAt: topic.proposedAt, createdAt: topic.updatedAt }
      : { id: first.id, filter: "flagged", at: "2026-12-01T00:00:00.000000Z" };
    let drop!: (error: Error) => void;
    const pending = new Promise((_, reject) => { drop = reject; });
    call.mockResolvedValueOnce({ [list]: [first], page: { hasMore: true }, flaggedCount: 2, nextCursor })
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({
        [list]: [{ ...first, id: "last", name: "Last topic", title: "Last video" }],
        page: { hasMore: false }, flaggedCount: 1,
      });
    render(topics ? <TopicReview /> : <VideoReview />);
    await userEvent.click(await screen.findByRole("button", { name: "Show more " + list }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    if (!topics) await userEvent.type(screen.getByLabelText("How it was resolved"), "Done");
    await userEvent.click(screen.getByRole("button", { name: topics ? "Approve" : "Resolve" }));
    expect(retry.hasAttribute("disabled")).toBe(true);
    await act(async () => drop(new Error("lost after commit")));
    await userEvent.click(retry);
    expect(call).toHaveBeenLastCalledWith(list, expect.objectContaining({ after: nextCursor }));
    expect(call.mock.calls.at(-1)).toEqual(call.mock.calls[1]);
    await screen.findByText(topics ? "Last topic" : "Last video");
  });
});

describe("the course outline", () => {
  const course: AdminCourse = {
    revision: "c".repeat(64),
    outlineVersion: "a".repeat(64),
    course: {
      id: "44444444-4444-4444-8444-444444444444",
      slug: "pg",
      title: "Postgres",
      goal: "",
      description: "",
      level: null,
      coverUrl: null,
      status: "draft",
      publishedAt: null,
      updatedAt: "2026-12-06T10:00:00.000Z",
      lessonCount: 2,
      unavailableCount: 0,
    },
    modules: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        title: "Start",
        lessons: [
          {
            id: "66666666-6666-4666-8666-666666666666",
            kind: "section",
            title: null,
            sectionId: topic.sections[0]!.sectionId,
            videoId: topic.sections[0]!.videoId,
            sourceTitle: "Too many clients",
            videoTitle: "Stream 1",
            videoPublishedAt: "2026-10-23T18:00:00.000Z",
            startSeconds: 8070,
            endSeconds: 8590,
            available: true,
            unavailableReason: null,
          },
          {
            id: "77777777-7777-4777-8777-777777777777",
            kind: "video",
            title: "The fix",
            sectionId: null,
            videoId: "88888888-8888-4888-8888-888888888888",
            sourceTitle: "Serverless runs Postgres out of connections",
            videoTitle: "Serverless runs Postgres out of connections",
            videoPublishedAt: "2026-12-02T18:00:00.000Z",
            startSeconds: null,
            endSeconds: null,
            available: true,
            unavailableReason: null,
          },
        ],
      },
    ],
  };

  it("round-trips a saved outline, keeping ids and pointing each lesson at its section or video", () => {
    expect(toOutline(course, toDraft(course))).toEqual({
      courseId: course.course.id,
      outlineVersion: course.outlineVersion,
      expectedStatus: "draft",
      modules: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          title: "Start",
          lessons: [
            { id: "66666666-6666-4666-8666-666666666666", title: null, kind: "section", sectionId: topic.sections[0]!.sectionId },
            {
              id: "77777777-7777-4777-8777-777777777777",
              title: "The fix",
              kind: "video",
              videoId: "88888888-8888-4888-8888-888888888888",
            },
          ],
        },
      ],
    });
  });

  function openEditor(saved: AdminCourse, initial = course) {
    window.history.replaceState(null, "", `/admin/course?id=${course.course.id}`);
    call.mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ sections: [], videos: [], page: { hasMore: false } })
      .mockResolvedValueOnce(saved);
    render(<CourseEditor />);
  }

  it("publishes only the revision being reviewed and closes an outdated delete confirmation", async () => {
    const saved = { ...course, revision: "d".repeat(64), course: { ...course.course, goal: "New" } };
    openEditor(saved);
    const remove = await screen.findByRole("button", { name: "Delete draft" });
    await userEvent.click(remove);
    expect(screen.getByText("Delete this draft and its outline?")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Goal"), "New");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    await screen.findByText("Details saved.");
    expect(screen.queryByText("Delete this draft and its outline?")).toBeNull();
    call.mockRejectedValue(new AdminError("CONFLICT", "Review the latest version."));
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(call).toHaveBeenLastCalledWith("course-publish", {
      courseId: course.course.id, revision: saved.revision, published: true,
    });
    await screen.findByText("Review the latest version.");
    await userEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    expect(call).toHaveBeenLastCalledWith("course-delete", { courseId: course.course.id, revision: saved.revision });
    expect(screen.queryByText("Delete this draft and its outline?")).toBeNull();
  });

  it("does not delete an outline another tab saved and this one never showed", async () => {
    const lesson = { ...course.modules[0]!.lessons[1]!, id: "third", title: "Added in another tab", videoId: "third-video" };
    const saved = {
      ...course, revision: "d".repeat(64), outlineVersion: "b".repeat(64), course: { ...course.course, goal: "Goal" },
      modules: [{ ...course.modules[0]!, lessons: [...course.modules[0]!.lessons, lesson] }],
    };
    openEditor(saved);
    await userEvent.type(await screen.findByLabelText("Module 1 title"), " here");
    await userEvent.type(screen.getByLabelText("Goal"), "Goal");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    await screen.findByText("Details saved.");
    expect(screen.queryByDisplayValue("Added in another tab")).toBeNull();
    const remove = screen.getByRole("button", { name: "Delete draft" });
    expect(remove.hasAttribute("disabled")).toBe(true);
    await userEvent.click(remove);
    expect(screen.queryByText("Delete this draft and its outline?")).toBeNull();
    expect(call).not.toHaveBeenCalledWith("course-delete", expect.anything());
  });

  it("tells streams that share a title apart by date, in the library and under a custom lesson title", async () => {
    window.history.replaceState(null, "", `/admin/course?id=${course.course.id}`);
    const stream = { id: "one", title: "Vibe coding", durationSeconds: 60, available: true, publishedAt: "2026-12-06T00:00:00.000Z" };
    call.mockResolvedValueOnce(course)
      .mockResolvedValueOnce({ sections: [], videos: [], page: { hasMore: false } })
      .mockResolvedValueOnce({ sections: [], videos: [stream, { ...stream, id: "two", publishedAt: "2026-12-07T00:00:00.000Z" }], page: { hasMore: false } });
    render(<CourseEditor />);
    expect(await screen.findByText("Too many clients · Stream 1 · 23 Oct 2026 · 2:14:30-2:23:10")).toBeTruthy();
    expect(screen.getByText("Serverless runs Postgres out of connections · Whole video · 2 Dec 2026")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Whole videos" }));
    await screen.findByText("6 Dec 2026 · 1:00");
    await userEvent.click(screen.getByRole("button", { name: "Add Vibe coding, 7 Dec 2026" }));
    expect(screen.getByText("Vibe coding · Whole video · 7 Dec 2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Vibe coding, 7 Dec 2026" })).toBeTruthy();
  });

  it("preserves all draft edits and keeps the address editable when another tab publishes", async () => {
    window.history.replaceState(null, "", `/admin/course?id=${course.course.id}`);
    call.mockResolvedValueOnce(course)
      .mockResolvedValueOnce({ sections: [], videos: [], page: { hasMore: false } })
      .mockRejectedValue(new AdminError("CONFLICT", "This course is now published."));
    render(<CourseEditor />);
    await userEvent.type(await screen.findByLabelText("Address"), "-local");
    await userEvent.type(screen.getByLabelText("Goal"), "Local");
    await userEvent.type(screen.getByLabelText("Module 1 title"), " here");
    for (const part of ["outline", "details"]) {
      await userEvent.click(screen.getByRole("button", { name: "Save " + part }));
      expect(call).toHaveBeenLastCalledWith(part === "outline" ? "course-outline" : "course-update",
        expect.objectContaining({ expectedStatus: "draft" }));
      expect(screen.getByDisplayValue("pg-local").hasAttribute("disabled")).toBe(false);
      expect(screen.getByDisplayValue("Local")).toBeTruthy();
      expect(screen.getByDisplayValue("Start here")).toBeTruthy();
    }
    expect(screen.getAllByText("This course is now published.")).toHaveLength(2);
  });

  it.each([false, true])("reconciles a newer outline after saving details (dirty: %s)", async (dirty) => {
    const saved = {
      ...course, course: { ...course.course, goal: "Goal" }, outlineVersion: "b".repeat(64),
      modules: [...course.modules, { id: "new", title: "Added remotely", lessons: [] }],
    };
    openEditor(saved);
    await screen.findByDisplayValue("Start");
    if (dirty) await userEvent.click(screen.getByRole("button", { name: "Add module" }));
    await userEvent.type(screen.getByLabelText("Goal"), "Goal");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    await screen.findByText("Details saved.");
    const save = screen.getByRole("button", { name: "Save outline" });
    if (dirty) {
      expect(screen.getByDisplayValue("Module 2")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain("outline changed elsewhere");
      expect(save.hasAttribute("disabled")).toBe(true);
    } else {
      expect(screen.getByDisplayValue("Added remotely")).toBeTruthy();
      await userEvent.type(screen.getByLabelText("Module 1 title"), " here");
      call.mockResolvedValueOnce(saved);
      await userEvent.click(save);
      expect(call).toHaveBeenLastCalledWith("course-outline", expect.objectContaining({
        outlineVersion: saved.outlineVersion,
        modules: expect.arrayContaining([saved.modules[1]]),
      }));
    }
  });

  it.each(["outline", "publication"])("merges untouched details on %s but keeps local edits", async (action) => {
    const saved = { ...course, course: { ...course.course, title: "New title" } };
    const initial = action === "outline" ? course : { ...course, course: { ...course.course, status: "published" as const } };
    openEditor(saved, initial);
    await userEvent.type(await screen.findByLabelText("Goal"), "My goal");
    if (action === "outline") await userEvent.type(screen.getByLabelText("Module 1 title"), " here");
    await userEvent.click(screen.getByRole("button", { name: action === "outline" ? "Save outline" : "Back to draft" }));
    await screen.findByDisplayValue("New title");
    expect(screen.getByDisplayValue("My goal")).toBeTruthy();
    call.mockResolvedValueOnce(saved);
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(call).toHaveBeenLastCalledWith("course-update", {
      courseId: course.course.id, expectedStatus: "draft", goal: "My goal", expected: expect.objectContaining({ title: "New title" }),
    });
  });

  it("requires a choice when the same field changed locally and in another tab", async () => {
    openEditor({ ...course, course: { ...course.course, goal: "Remote" } });
    await userEvent.type(await screen.findByLabelText("Goal"), "Local");
    await userEvent.type(screen.getByLabelText("Module 1 title"), " here");
    await userEvent.click(screen.getByRole("button", { name: "Save outline" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Remote");
    expect(screen.getByDisplayValue("Local")).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save details" });
    const remove = screen.getByRole("button", { name: "Delete draft" });
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(remove.hasAttribute("disabled")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Keep my edit" }));
    expect(save.hasAttribute("disabled")).toBe(false);
    expect(remove.hasAttribute("disabled")).toBe(false);
  });

  it("keeps unsaved outline edits when returning to draft", async () => {
    window.history.replaceState(null, "", `/admin/course?id=${course.course.id}`);
    call.mockImplementation(async (fn) => {
      if (fn === "course") return { ...course, course: { ...course.course, status: "published" } };
      if (fn === "library") return { sections: [], videos: [], page: { hasMore: false } };
      if (fn === "course-publish") return course;
      throw new Error(`unexpected ${fn}`);
    });
    render(<CourseEditor />);
    await userEvent.click(await screen.findByRole("button", { name: "Add module" }));
    await userEvent.click(screen.getByRole("button", { name: "Back to draft" }));
    const publish = await screen.findByRole("button", { name: "Publish" });
    expect(screen.getByDisplayValue("Module 2")).toBeTruthy();
    expect(publish.hasAttribute("disabled")).toBe(true);
  });

  it("can reach older library items and starts each search at the first page", async () => {
    window.history.replaceState(null, "", `/admin/course?id=${course.course.id}`);
    call.mockResolvedValueOnce(course)
      .mockResolvedValueOnce({ sections: [], videos: [], page: { hasMore: true } })
      .mockResolvedValueOnce({ sections: [], videos: [], page: { hasMore: false } })
      .mockResolvedValueOnce({ sections: [], videos: [], page: { hasMore: false } });
    render(<CourseEditor />);
    await userEvent.click(await screen.findByRole("button", { name: "Next" }));
    await screen.findByText("Page 2");
    expect(call).toHaveBeenLastCalledWith("library", { kind: "sections", offset: 30, limit: 30 });
    await userEvent.type(screen.getByLabelText("Words in the title"), "Pool");
    await userEvent.click(screen.getByRole("button", { name: "Find" }));
    expect(call).toHaveBeenLastCalledWith("library", { kind: "sections", query: "Pool", offset: 0, limit: 30 });
  });

  it("makes an address from a title", () => {
    expect(slugify("  Postgres for App Developers! ")).toBe("postgres-for-app-developers");
    expect(slugify("Café & k3s")).toBe("cafe-k3s");
  });
});
