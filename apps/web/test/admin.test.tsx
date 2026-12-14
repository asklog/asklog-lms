import type { AdminCourse, AdminTopic } from "@asklog-lms/contracts";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminGate } from "@/components/admin/AdminGate";
import { slugify } from "@/components/admin/CourseList";
import { CourseEditor, toDraft, toOutline } from "@/components/admin/CourseEditor";
import { TopicReview } from "@/components/admin/TopicReview";
import { TabBar } from "@/components/site/TabBar";
import { VideoReview } from "@/components/admin/VideoReview";
import type { Session, SessionUser } from "@/lib/auth";
import { AdminError, adminCall } from "@/lib/admin";

vi.mock("@/lib/admin", async (original) => ({
  ...(await original<typeof import("@/lib/admin")>()),
  adminCall: vi.fn(),
}));

let session: Session;
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  useSession: () => session,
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

  it("asks for sign-in when the session expires before the admin check", async () => {
    call.mockRejectedValue(new AdminError("UNAUTHENTICATED", "Sign in to do this."));
    render(<AdminGate>secret admin</AdminGate>);
    expect(await screen.findByRole("heading", { name: "Sign in to open the admin" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/sign-in\?next=/);
    expect(screen.queryByText("secret admin")).toBeNull();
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

describe("TopicReview", () => {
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
    expect(call).toHaveBeenCalledWith("topic-update", { topicId: topic.id, status: "approved" });
  });

  it("keeps the active filter and pages past only the still-proposed topics", async () => {
    call.mockResolvedValueOnce({ topics: [topic], page: { hasMore: true } })
      .mockResolvedValueOnce({ ...topic, status: "approved" })
      .mockResolvedValueOnce({ topics: [{ ...topic, id: "next", name: "Pool size" }], page: { hasMore: false } });
    render(<TopicReview />);
    const card = await screen.findByRole("article", { name: topic.name });
    await userEvent.click(screen.getByRole("button", { name: "To review" }));
    await userEvent.click(within(card).getByRole("button", { name: "Approve" }));
    await within(card).findByText("Approved");
    await userEvent.click(screen.getByRole("button", { name: "Show more topics" }));
    await screen.findByRole("article", { name: "Pool size" });
    expect(call).toHaveBeenLastCalledWith("topics", { status: "proposed", offset: 0, limit: 50 });
    expect(screen.getAllByRole("article")).toHaveLength(2);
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
});

describe("VideoReview", () => {
  it("resolves the exact flag reviewed, then gets the next flag without skipping or counting twice", async () => {
    const flaggedAt = "2026-12-01T00:00:00.000Z";
    const video = {
      id: "video", title: "Stream", courses: [], flaggedAt, flagResolvedAt: null, durationSeconds: null,
      availability: "unavailable", playbackConfirmedAt: null,
    };
    call.mockResolvedValueOnce({ videos: [video], page: { hasMore: true }, flaggedCount: 2 })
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
    expect(call).toHaveBeenLastCalledWith("videos", { filter: "flagged", offset: 0, limit: 50 });
    expect(screen.getByRole("button", { name: /Flagged\s*1/ })).toBeTruthy();
  });
});

describe("the course outline", () => {
  const course: AdminCourse = {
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
    expect(toOutline(course.course.id, toDraft(course))).toEqual({
      courseId: course.course.id,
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
