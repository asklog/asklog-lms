import type { AdminCourse, AdminTopic } from "@asklog-lms/contracts";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminGate } from "@/components/admin/AdminGate";
import { slugify } from "@/components/admin/CourseList";
import { toDraft, toOutline } from "@/components/admin/CourseEditor";
import { TopicReview } from "@/components/admin/TopicReview";
import { AdminError, adminCall } from "@/lib/admin";

vi.mock("@/lib/admin", async (original) => ({
  ...(await original<typeof import("@/lib/admin")>()),
  adminCall: vi.fn(),
}));

const call = vi.mocked(adminCall);

beforeEach(() => {
  call.mockReset();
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
  it("asks a signed-out visitor to sign in, and shows nothing of the admin", async () => {
    call.mockRejectedValue(new AdminError("UNAUTHENTICATED", "Sign in to do this."));
    render(<AdminGate>secret admin</AdminGate>);
    expect(await screen.findByRole("heading", { name: "Sign in to open the admin" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/sign-in\?next=/);
    expect(screen.queryByText("secret admin")).toBeNull();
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

  it("makes an address from a title", () => {
    expect(slugify("  Postgres for App Developers! ")).toBe("postgres-for-app-developers");
    expect(slugify("Café & k3s")).toBe("cafe-k3s");
  });
});
