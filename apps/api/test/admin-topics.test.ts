import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { db } from "../src/db/client.js";
import { channels, sections, sectionTopics, topics, videos } from "../src/db/schema.js";
import { functions } from "../src/functions/index.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();

let server: Server;
let base: string;
let sectionIds: string[];

beforeAll(async () => {
  const [channel] = await db().insert(channels).values({ externalId: "UCtest", title: "Test channel" }).returning();
  const [video] = await db()
    .insert(videos)
    .values({
      channelId: channel!.id,
      externalId: "abcdefghijk",
      title: "Stream 1",
      privacyStatus: "public",
      embeddable: true,
      availability: "available",
      durationSeconds: 7200,
    })
    .returning();
  const rows = await db()
    .insert(sections)
    .values([
      { videoId: video!.id, startSeconds: 0, endSeconds: 600, title: "Intro", source: "chapter" },
      { videoId: video!.id, startSeconds: 600, endSeconds: 1200, title: "Argo CD sync", source: "chapter" },
    ])
    .returning({ id: sections.id });
  sectionIds = rows.map((row) => row.id);

  // The caller comes from a header here, standing in for the session cookie.
  const app = createApp({
    functions,
    resolveCaller: async (req) => {
      const id = req.headers["x-test-user"];
      if (typeof id !== "string") return null;
      return { id, role: id === "subham" ? "admin" : "learner" };
    },
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

let argo: string;
let helm: string;

beforeEach(async () => {
  await db().delete(sectionTopics);
  await db().delete(topics);
  const rows = await db()
    .insert(topics)
    .values([
      { slug: "argo-cd", name: "Argo CD", proposedBy: "claude", proposedAt: new Date("2026-12-01T00:00:00Z") },
      { slug: "helm", name: "Helm", proposedBy: "codex", proposedAt: new Date("2026-12-02T00:00:00Z") },
    ])
    .returning({ id: topics.id });
  [argo, helm] = rows.map((row) => row.id) as [string, string];
  await db()
    .insert(sectionTopics)
    .values([
      { topicId: argo, sectionId: sectionIds[1]!, proposedBy: "claude" },
      { topicId: argo, sectionId: sectionIds[0]!, proposedBy: "claude" },
    ]);
});

async function call(fn: string, data: unknown, user: string | null = "subham") {
  const response = await fetch(`${base}/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(user && { "x-test-user": user }) },
    body: JSON.stringify(data),
  });
  return response.json();
}

const refused = (errorCode: string) => ({ status: "error", errorCode });

describe("admin functions", () => {
  it("ask for sign-in, and refuse anyone but an admin", async () => {
    for (const [fn, data] of [
      ["admin/session", {}],
      ["admin/topics", {}],
      ["admin/topic-update", { topicId: argo, expectedName: "Argo CD", status: "approved" }],
      ["admin/topic-section-update", { topicId: argo, expectedName: "Argo CD", sectionId: sectionIds[0], expectedSectionTitle: "Intro", status: "approved" }],
    ] as const) {
      expect(await call(fn, data, null)).toMatchObject(refused("UNAUTHENTICATED"));
      expect(await call(fn, data, "ana")).toMatchObject(refused("FORBIDDEN"));
    }
    const [topic] = await db().select().from(topics).where(eq(topics.id, argo));
    expect(topic!.status).toBe("proposed");
  });

  it("admin/session answers the admin", async () => {
    expect(await call("admin/session", {})).toEqual({ status: "ok", output: { id: "subham", role: "admin" } });
  });

  it("answers 400 with an envelope to a body that is not JSON", async () => {
    const response = await fetch(`${base}/admin/topic-update`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "subham" },
      body: "{not json",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject(refused("INVALID_INPUT"));
  });
});

describe("admin/topics", () => {
  it("lists topics newest proposal first, with their sections in video order", async () => {
    const { status, output } = await call("admin/topics", {});
    expect(status).toBe("ok");
    expect(output.page).toEqual({ limit: 50, offset: 0, hasMore: false });
    expect(output.topics.map((t: { name: string }) => t.name)).toEqual(["Helm", "Argo CD"]);
    expect(output.topics[1].sections.map((s: { sectionTitle: string }) => s.sectionTitle)).toEqual(["Intro", "Argo CD sync"]);
    expect(output.topics[1].sections[0]).toMatchObject({ status: "proposed", videoTitle: "Stream 1", startSeconds: 0, endSeconds: 600 });
  });

  it("filters by status and pages", async () => {
    await call("admin/topic-update", { topicId: helm, expectedName: "Helm", status: "approved" });
    const approved = await call("admin/topics", { status: "approved" });
    expect(approved.output.topics.map((t: { name: string }) => t.name)).toEqual(["Helm"]);
    const first = await call("admin/topics", { limit: 1 });
    expect(first.output.page.hasMore).toBe(true);
  });

  it("reaches topic 51 when a decision moves the page boundary, even for equal and null timestamps", async () => {
    await db().insert(topics).values(Array.from({ length: 49 }, (_, i) => ({ slug: `t-${i}`, name: `T ${i}` })));
    const query = { status: "proposed", limit: 50 };
    const first = (await call("admin/topics", query)).output;
    const last = (await call("admin/topics", { ...query, offset: 50 })).output.topics;
    expect(first.nextCursor).toMatchObject({ proposedAt: null, id: first.topics[49].id });
    expect(last).toHaveLength(1);
    // A different tab made both decisions. The anchor itself has left the queue.
    for (const index of [0, 49]) {
      await call("admin/topic-update", { topicId: first.topics[index].id, expectedName: first.topics[index].name, status: "approved" });
    }
    const next = await call("admin/topics", { ...query, after: first.nextCursor });
    expect(next.output).toMatchObject({ topics: last, nextCursor: null });
  });

  it("preserves sub-millisecond proposal and creation times in the cursor", async () => {
    await db().update(topics).set({
      proposedAt: sql`'2026-12-01 10:00:00.000777+00'::timestamptz`,
      createdAt: sql`'2026-12-01 10:00:00.000456+00'::timestamptz`,
    });
    const first = (await call("admin/topics", { limit: 1 })).output;
    expect(first.nextCursor).toMatchObject({
      proposedAt: "2026-12-01T10:00:00.000777Z", createdAt: "2026-12-01T10:00:00.000456Z",
    });
    const next = (await call("admin/topics", { limit: 1, after: first.nextCursor })).output;
    expect(next.topics).toHaveLength(1);
    expect(next.topics[0].id).not.toBe(first.topics[0].id);
  });

  it("offers a next page only while its offset is one the caller may ask for", async () => {
    // 1,003 topics: rows remain after offset 999 either way; the cap (1,000) decides.
    await db()
      .insert(topics)
      .values(Array.from({ length: 1001 }, (_, i) => ({ slug: `t-${i}`, name: `T ${i}` })));
    expect((await call("admin/topics", { limit: 1, offset: 999 })).output.page.hasMore).toBe(true);
    expect((await call("admin/topics", { limit: 2, offset: 999 })).output.page.hasMore).toBe(false);
    expect(await call("admin/topics", { limit: 1, offset: 1001 })).toMatchObject(refused("INVALID_INPUT"));
  });

  it("refuses an unknown status", async () => {
    expect(await call("admin/topics", { status: "maybe" })).toMatchObject(refused("INVALID_INPUT"));
  });
});

describe("admin/topic-update", () => {
  it("approves a topic", async () => {
    const answer = await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", status: "approved" });
    expect(answer).toMatchObject({ status: "ok", output: { id: argo, status: "approved", name: "Argo CD" } });
  });

  it("renames a topic and keeps the old name as an alias", async () => {
    const answer = await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", name: "  Argo CD sync  " });
    expect(answer.output).toMatchObject({ name: "Argo CD sync", aliases: ["Argo CD"] });
    // A change of case is a correction: no alias for it.
    const recased = await call("admin/topic-update", { topicId: helm, expectedName: "Helm", name: "HELM" });
    expect(recased.output).toMatchObject({ name: "HELM", aliases: [] });
  });

  it("refuses a name another live topic has, ignoring case", async () => {
    expect(await call("admin/topic-update", { topicId: helm, expectedName: "Helm", name: "argo cd" })).toMatchObject(refused("CONFLICT"));
  });

  it("allows a rejected topic's name, but not bringing the rejected one back while it is taken", async () => {
    await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", status: "rejected" });
    expect(await call("admin/topic-update", { topicId: helm, expectedName: "Helm", name: "ARGO CD" })).toMatchObject({ status: "ok" });
    // A status-only change is held to the same rule.
    expect(await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", status: "approved" })).toMatchObject(refused("CONFLICT"));
  });

  it("holds the name rule when two renames race", async () => {
    const answers = await Promise.all([
      call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", name: "Kubernetes" }),
      call("admin/topic-update", { topicId: helm, expectedName: "Helm", name: "kubernetes" }),
    ]);
    expect(answers.map((a) => a.status).sort()).toEqual(["error", "ok"]);
    expect(answers.find((a) => a.status === "error")).toMatchObject(refused("CONFLICT"));
  });

  it("refuses a decision or a rename on a name another tab has changed, then takes one on the current name", async () => {
    await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", name: "Redis eviction" });
    for (const change of [{ status: "approved" }, { status: "rejected" }, { name: "GitOps" }]) {
      expect(await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", ...change })).toMatchObject({
        ...refused("CONFLICT"),
        errorMessage: "This topic is now called “Redis eviction”. Review it before you decide.",
      });
    }
    const { output } = await call("admin/topic", { topicId: argo });
    expect(output).toMatchObject({ name: "Redis eviction", status: "proposed", sections: [{ status: "proposed" }, { status: "proposed" }] });
    expect(await call("admin/topic-update", { topicId: argo, expectedName: output.name, status: "approved" })).toMatchObject({
      output: { name: "Redis eviction", status: "approved" },
    });
  });

  it("needs the name the reviewer saw", async () => {
    expect(await call("admin/topic-update", { topicId: argo, status: "approved" })).toMatchObject(refused("INVALID_INPUT"));
    expect(await call("admin/topic", { topicId: "00000000-0000-4000-8000-000000000000" })).toMatchObject(refused("NOT_FOUND"));
  });

  it("refuses an empty change, a missing topic, or setting proposed", async () => {
    expect(await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD" })).toMatchObject(refused("INVALID_INPUT"));
    expect(await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", status: "proposed" })).toMatchObject(refused("INVALID_INPUT"));
    expect(await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", name: "   " })).toMatchObject(refused("INVALID_INPUT"));
    expect(await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", slug: "x", status: "approved" })).toMatchObject(refused("INVALID_INPUT"));
    expect(
      await call("admin/topic-update", { topicId: "00000000-0000-4000-8000-000000000000", expectedName: "Gone", status: "approved" }),
    ).toMatchObject(refused("NOT_FOUND"));
  });
});

describe("admin/topic-section-update", () => {
  it("approves one section's tag and leaves the others", async () => {
    const answer = await call("admin/topic-section-update", { topicId: argo, expectedName: "Argo CD", sectionId: sectionIds[1], expectedSectionTitle: "Argo CD sync", status: "approved" });
    expect(answer).toMatchObject({ status: "ok", output: { sectionId: sectionIds[1], sectionTitle: "Argo CD sync", status: "approved" } });
    const { output } = await call("admin/topics", {});
    const argoTopic = output.topics.find((t: { id: string }) => t.id === argo);
    expect(argoTopic.sections.map((s: { status: string }) => s.status)).toEqual(["proposed", "approved"]);
  });

  it("refuses to approve a tag under a rejected topic, but may reject it", async () => {
    await call("admin/topic-update", { topicId: argo, expectedName: "Argo CD", status: "rejected" });
    expect(
      await call("admin/topic-section-update", { topicId: argo, expectedName: "Argo CD", sectionId: sectionIds[0], expectedSectionTitle: "Intro", status: "approved" }),
    ).toMatchObject(refused("CONFLICT"));
    expect(
      await call("admin/topic-section-update", { topicId: argo, expectedName: "Argo CD", sectionId: sectionIds[0], expectedSectionTitle: "Intro", status: "rejected" }),
    ).toMatchObject({ status: "ok", output: { status: "rejected" } });
  });

  it("waits for a rejection of the topic still in progress, then refuses", async () => {
    let answer: Promise<{ status: string; errorCode?: string }> | undefined;
    let settled = false;
    await db().transaction(async (tx) => {
      await tx.update(topics).set({ status: "rejected" }).where(eq(topics.id, argo));
      answer = call("admin/topic-section-update", { topicId: argo, expectedName: "Argo CD", sectionId: sectionIds[0], expectedSectionTitle: "Intro", status: "approved" });
      void answer.then(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      // The approval is blocked on the topic's row, not decided from a stale read.
      expect(settled).toBe(false);
    });
    expect(await answer).toMatchObject(refused("CONFLICT"));
    const [row] = await db().select().from(sectionTopics).where(eq(sectionTopics.sectionId, sectionIds[0]!));
    expect(row!.status).toBe("proposed");
  });

  it("refuses a section decision without the title the reviewer saw, or on another one", async () => {
    const decision = { topicId: argo, expectedName: "Argo CD", sectionId: sectionIds[0], status: "approved" };
    expect(await call("admin/topic-section-update", decision)).toMatchObject(refused("INVALID_INPUT"));
    expect(await call("admin/topic-section-update", { ...decision, expectedSectionTitle: "Outro" })).toMatchObject(refused("CONFLICT"));
  });

  it.each(["approved", "rejected"])("waits for a rename still in progress, then refuses a section %s under the old name", async (status) => {
    let answer: Promise<unknown> | undefined;
    let settled = false;
    await db().transaction(async (tx) => {
      await tx.update(topics).set({ name: "Queue metrics" }).where(eq(topics.id, argo));
      answer = call("admin/topic-section-update", { topicId: argo, expectedName: "Argo CD", sectionId: sectionIds[0], expectedSectionTitle: "Intro", status });
      void answer.then(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
    });
    expect(await answer).toMatchObject(refused("CONFLICT"));
    const [row] = await db().select().from(sectionTopics).where(eq(sectionTopics.sectionId, sectionIds[0]!));
    expect(row!.status).toBe("proposed");
  });

  it("answers NOT_FOUND for a section the topic does not tag, or a missing topic", async () => {
    expect(
      await call("admin/topic-section-update", { topicId: helm, expectedName: "Helm", sectionId: sectionIds[0], expectedSectionTitle: "Intro", status: "approved" }),
    ).toMatchObject(refused("NOT_FOUND"));
    expect(
      await call("admin/topic-section-update", {
        topicId: "00000000-0000-4000-8000-000000000000",
        expectedName: "Gone",
        sectionId: sectionIds[0],
        expectedSectionTitle: "Intro",
        status: "approved",
      }),
    ).toMatchObject(refused("NOT_FOUND"));
  });
});
