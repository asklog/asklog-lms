import { guidedSave, type StreamContent } from "@asklog-lms/contracts";
import { emptyCounts, loadStreamContent, type PlaybackCheck } from "../src/content/load.js";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { seed } from "../scripts/sample-data.js";
import { createApp } from "../src/app.js";
import { db } from "../src/db/client.js";
import { guidedProgress, lessons, sections, users, videos } from "../src/db/schema.js";
import { functions } from "../src/functions/index.js";
import { useTestDatabase } from "./helpers/database.js";

useTestDatabase();
let server: Server;
let base: string;

beforeAll(async () => {
  await seed(db());
  await db().insert(users).values(["one", "two"].map((id) => ({ id, name: id, email: id + "@example.com" })));
  server = createApp({
    functions,
    resolveCaller: async (req) => {
      const id = req.header("x-test-user");
      return id ? { id, role: id === "editor" ? "admin" : "learner" } : null;
    },
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function call(fn: string, data: unknown, user = fn.startsWith("admin/") ? "editor" : "one") {
  const response = await fetch(`${base}/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": user },
    body: JSON.stringify(data),
  });
  return response.json();
}

const manual = { method: "manual" };
const task = { id: randomUUID(), title: "First", kind: "task", body: "Make a plan", required: true, gate: "sequence", rule: manual };
const read = { ...task, id: randomUUID(), title: "Second", kind: "read", body: "Private reading" };
const draft = (steps: unknown[]) => ({ title: "Practice", description: "", modules: [{ title: "Begin", steps }] });
const refused = (errorCode: string) => ({ status: "error", errorCode });
const create = (slug: string) => call("admin/guided-create", { slug, title: "Practice" });
const save = (slug: string, steps: unknown[], revision = 1) => call("admin/guided-save", { slug, revision, draft: draft(steps) });
const publish = (slug: string, revision = 2) => call("admin/guided-publish", { slug, revision });
const start = (slug: string, version = 2, user = "one") => call("guided/start", { slug, version }, user);
const open = (slug: string, stepId: string, user = "one") => call("guided/step", { slug, version: 2, stepId }, user);
const submit = (slug: string, stepId: string, action: unknown) => call("guided/submit", { slug, version: 2, stepId, action });

async function launch(slug: string, steps: unknown[]) {
  await create(slug);
  expect(await save(slug, steps)).toMatchObject({ status: "ok" });
  expect(await publish(slug)).toMatchObject({ status: "ok" });
  const result = await start(slug);
  expect(result.status).toBe("ok");
  return result.output;
}

it("creates only blank drafts and keeps the editor and learner calls behind their respective roles", async () => {
  for (const name of ["courses", "course", "create", "save", "publish"]) {
    expect(await call("admin/guided-" + name, {}, "")).toMatchObject(refused("UNAUTHENTICATED"));
    expect(await call("admin/guided-" + name, {}, "two")).toMatchObject(refused("FORBIDDEN"));
  }
  for (const name of ["start", "step", "submit"]) {
    expect(await call("guided/" + name, {}, "")).toMatchObject(refused("UNAUTHENTICATED"));
  }
  const slug = "blank";
  expect((await create(slug)).output).toEqual({ slug, revision: 1, publishedVersion: null, draft: { ...draft([]), modules: [] } });
  expect(await create(slug)).toMatchObject(refused("CONFLICT"));
  expect(await publish(slug, 1)).toMatchObject(refused("CONFLICT"));
  expect((await call("admin/guided-courses", {})).output.courses).toHaveLength(1);
  expect((await call("guided/courses", {}, "")).output.courses).toEqual([]);
  expect(await call("guided/outline", { slug }, "")).toMatchObject(refused("NOT_FOUND"));
  expect(await start(slug)).toMatchObject(refused("NOT_FOUND"));
});

it("refuses invalid gates, duplicate IDs, empty content and impossible grading rules", async () => {
  const slug = "checks";
  await create(slug);
  for (const steps of [
    [task, task], [{ ...task, gate: read.id }, read], [{ ...task, gate: task.id }],
    [{ ...task, required: false }, { ...read, gate: task.id }], [{ ...task, body: " " }],
    [{ ...task, kind: "quiz" }], [{ ...task, kind: "checklist", rule: { method: "checklist", items: [] } }],
    [{ ...task, rule: { method: "quiz", passCount: 1, questions: [{ prompt: "Q", choices: ["A", "B"], answer: 2 }] } }],
  ]) expect(await save(slug, steps)).toMatchObject(refused("INVALID_INPUT"));
  expect((await save(slug, [{ ...task, required: false }])).output.revision).toBe(2);
  expect(await publish(slug)).toMatchObject(refused("CONFLICT"));
});

it("serializes competing edits and pins existing learners to their published content and credit", async () => {
  const slug = "revisions";
  await create(slug);
  const writes = await Promise.all([save(slug, [task, read]), save(slug, [task, read])]);
  expect(writes.map((r) => r.status).sort()).toEqual(["error", "ok"]);
  expect(await publish(slug, 1)).toMatchObject(refused("CONFLICT"));
  await publish(slug);
  await start(slug);
  await submit(slug, task.id, manual);
  const changed = [{ ...task, body: "New instructions" }];
  await save(slug, changed, 2);
  expect((await call("admin/guided-course", { slug })).output.draft).toEqual(draft(changed));
  expect((await call("guided/outline", { slug })).output.version).toBe(2);
  expect((await publish(slug, 3)).output.publishedVersion).toBe(3);
  expect((await start(slug, 3)).output).toMatchObject({ version: 2, nextStepId: read.id, completedRequired: 1 });
  expect((await open(slug, task.id)).output).toMatchObject({ body: task.body, done: true });
  expect(await start(slug, 2, "two")).toMatchObject(refused("CONFLICT"));
  expect((await start(slug, 3, "two")).output).toMatchObject({ version: 3, nextStepId: task.id, completedRequired: 0 });
  expect(await open(slug, task.id, "two")).toMatchObject(refused("CONFLICT"));
  expect(await call("guided/submit", { slug, version: 3, stepId: task.id, action: manual })).toMatchObject(refused("CONFLICT"));
});

it("enforces locks across modules, batches and accounts, and counts concurrent confirmations once", async () => {
  const slug = "locks";
  await create(slug);
  const modules = [...draft([task]).modules, ...draft([read]).modules];
  await call("admin/guided-save", { slug, revision: 1, draft: { ...draft([]), modules } });
  await publish(slug);
  const path = (await start(slug)).output;
  expect(path.modules[1].steps[0]).toMatchObject({ state: "locked", blockedBy: task.id });
  expect(JSON.stringify(path)).not.toContain(read.body);
  expect(JSON.stringify(await call("guided/outline", { slug }, ""))).not.toContain(read.body);
  const data = { slug, version: 2, stepId: read.id };
  expect(await call("api", [
    { function: "guided/step", data },
    { function: "guided/submit", data: { ...data, action: manual } },
  ])).toMatchObject([refused("FORBIDDEN"), refused("FORBIDDEN")]);
  const both = await Promise.all([submit(slug, task.id, manual), submit(slug, task.id, manual)]);
  for (const result of both) expect(result.output.path).toMatchObject({ nextStepId: read.id, completedRequired: 1 });
  expect((await open(slug, read.id)).output.body).toBe(read.body);
  await start(slug, 2, "two");
  expect(await open(slug, read.id, "two")).toMatchObject(refused("FORBIDDEN"));
  expect((await submit(slug, read.id, manual)).output.path).toMatchObject({ nextStepId: null, completedRequired: 2 });
  expect((await open(slug, task.id)).output.done).toBe(true);
});

it("allows optional practice, open steps and explicit gates without changing the first required resume point", async () => {
  const slug = "gates";
  const bonus = { ...task, id: randomUUID(), required: false };
  const openStep = { ...task, id: randomUUID(), gate: "open" };
  const named = { ...task, id: randomUUID(), gate: openStep.id };
  const path = await launch(slug, [bonus, task, openStep, named, read]);
  expect(path.modules[0].steps).toMatchObject([
    { state: "available" }, { state: "next" }, { state: "available" },
    { state: "locked", blockedBy: openStep.id }, { state: "locked", blockedBy: task.id },
  ]);
  await submit(slug, openStep.id, manual);
  expect((await submit(slug, named.id, manual)).output.path.nextStepId).toBe(task.id);
  expect((await submit(slug, task.id, manual)).output.path.nextStepId).toBe(read.id);
  expect((await submit(slug, read.id, manual)).output.path).toMatchObject({ nextStepId: null, completedRequired: 4 });
  expect((await open(slug, bonus.id)).output.done).toBe(false);
});

it("saves partial checklists, requires confirmation, and grades quizzes privately with retries", async () => {
  const slug = "assessment";
  const items = [true, true, false].map((required, i) => ({ label: String(i), required }));
  const questions = [0, 1].map((answer) => ({ prompt: "Question " + answer, choices: ["A", "B"], answer, hint: "Try again" }));
  await launch(slug, [
    { ...task, kind: "checklist", rule: { method: "checklist", items } },
    { ...read, kind: "quiz", rule: { method: "quiz", questions, passCount: 2 } },
  ]);
  const check = (checked: number[], confirm: boolean) => submit(slug, task.id, { method: "checklist", checked, confirm });
  expect(await submit(slug, task.id, manual)).toMatchObject(refused("INVALID_INPUT"));
  expect(await check([0, 0], true)).toMatchObject(refused("INVALID_INPUT"));
  expect(await check([0, 2], true)).toMatchObject(refused("CONFLICT"));
  expect((await check([0], false)).output.done).toBe(false);
  expect((await open(slug, task.id)).output.checked).toEqual([0]);
  expect((await check([0, 1], true)).output.done).toBe(true);
  const quiz = (await open(slug, read.id)).output.rule;
  expect(quiz.questions[0]).toEqual({ prompt: "Question 0", choices: ["A", "B"] });
  const answer = (answers: number[]) => submit(slug, read.id, { method: "quiz", answers });
  expect(await answer([0])).toMatchObject(refused("INVALID_INPUT"));
  expect(await answer([0, 2])).toMatchObject(refused("INVALID_INPUT"));
  expect((await answer([0, 0])).output).toMatchObject({ score: 1, hints: ["Try again"], done: false });
  expect((await start(slug)).output.nextStepId).toBe(read.id);
  expect((await answer([0, 1])).output).toMatchObject({ score: 2, done: true, path: { nextStepId: null } });
});

it("applies the author's rule to a reading and keeps credit local to each course", async () => {
  const questions = [0, 1].map((answer) => ({ prompt: "Choose " + answer, choices: ["0", "1"], answer }));
  const reading = { ...read, rule: { method: "quiz", questions, passCount: 1 } };
  await launch("first-reading", [reading]);
  expect(await submit("first-reading", read.id, manual)).toMatchObject(refused("INVALID_INPUT"));
  expect((await submit("first-reading", read.id, { method: "quiz", answers: [0, 0] })).output)
    .toMatchObject({ score: 1, done: true });
  expect(await launch("second-reading", [reading])).toMatchObject({ nextStepId: read.id, completedRequired: 0 });
});

it("checks live sections, bounds resume time and keeps media playback separate from placement credit", async () => {
  const slug = "clips";
  const [section] = await db().select().from(sections).where(eq(sections.startSeconds, 900));
  const clip = { ...read, kind: "section", sectionId: section!.id };
  await create(slug);
  await save(slug, [{ ...clip, sectionId: randomUUID() }]);
  expect(await publish(slug)).toMatchObject(refused("CONFLICT"));
  const second = { ...clip, id: randomUUID() };
  await save(slug, [clip, second], 2);
  await publish(slug, 3);
  await start(slug, 3);
  const [legacy] = await db().select().from(lessons).where(eq(lessons.sectionId, clip.sectionId));
  expect(await call("progress/mark", { lessonId: legacy!.id, done: true })).toMatchObject({ status: "ok" });
  expect((await start(slug, 3)).output.nextStepId).toBe(clip.id);
  const data = { slug, version: 3, stepId: clip.id };
  const position = (positionSeconds: number, stepId = clip.id) =>
    call("guided/submit", { ...data, stepId, action: { method: "position", positionSeconds } });
  expect(await position(950, second.id)).toMatchObject(refused("FORBIDDEN"));
  expect(await position(899)).toMatchObject(refused("INVALID_INPUT"));
  expect(await position(1921)).toMatchObject(refused("INVALID_INPUT"));
  expect((await position(950)).output.done).toBe(false);
  expect((await call("guided/step", data)).output).toMatchObject({ positionSeconds: 950, section: { startSeconds: 900 } });
  expect((await call("guided/submit", { ...data, action: manual })).output.path.nextStepId).toBe(second.id);
  await db().update(videos).set({ excluded: true }).where(eq(videos.id, section!.videoId));
  const path = (await start(slug, 3)).output;
  expect(path.modules[0].steps).toMatchObject([{ state: "done", unavailable: true }, { state: "next", unavailable: true }]);
  expect(await call("guided/step", data)).toMatchObject(refused("CONFLICT"));
  expect(await call("guided/submit", { ...data, stepId: second.id, action: manual })).toMatchObject(refused("CONFLICT"));
  expect(await db().select().from(guidedProgress).where(eq(guidedProgress.stepId, second.id))).toHaveLength(0);
});

async function importedClip(slug: string, externalId: string) {
  const content: StreamContent = {
    video: {
      externalId, title: "Source", description: "", durationSeconds: 3600, publishedAt: "2026-12-01T00:00:00Z",
      thumbnailUrl: null, kind: "live",
    },
    sections: [{ startSeconds: 600, endSeconds: 3600, title: externalId, summary: null, transcript: null, topics: [] }],
  };
  const load = (check: PlaybackCheck = "public") => loadStreamContent(db(), content, emptyCounts(), {
    channel: { externalId: "UCguidedchannel000000000", title: "Guided", handle: "@guided" }, check, now: new Date(),
  });
  await load();
  const [section] = await db().select().from(sections).where(eq(sections.title, externalId));
  const clip = { ...task, kind: "section", sectionId: section!.id };
  await launch(slug, [clip]);
  const action = { method: "position", positionSeconds: 3000 };
  expect(await submit(slug, task.id, action)).toMatchObject({ status: "ok" });
  return { content, load, clip, action };
}

it("retains the section identity and position when an older pinned clip leaves and returns to a file", async () => {
  const slug = "restored";
  const { content, load, clip, action } = await importedClip(slug, "restore0001");
  await save(slug, [read], 2);
  await publish(slug, 3);
  const original = content.sections;
  content.sections = [];
  await load();
  content.sections = original;
  await load();
  expect(await open(slug, task.id)).toMatchObject({ output: { section: { id: clip.sectionId }, positionSeconds: 3000 } });
  expect(await submit(slug, task.id, action)).toMatchObject({ status: "ok" });
});

it.each([1200, null])("drops a stale position after a clip shortens to %s or its new duration", async (end) => {
  const slug = "short-" + end;
  const { content, load } = await importedClip(slug, end ? "shorten0001" : "shorten0002");
  content.sections[0]!.endSeconds = end;
  if (!end) content.video.durationSeconds = 1200;
  await load();
  expect((await open(slug, task.id)).output.positionSeconds).toBeNull();
});

it("flags a withdrawal affecting a guided course even when only a pinned version uses it", async () => {
  const slug = "withdrawn";
  const { load } = await importedClip(slug, "withdraw001");
  await save(slug, [read], 2);
  await publish(slug, 3);
  await load("removed");
  expect((await call("admin/videos", { filter: "flagged" })).output.videos).toContainEqual(expect.objectContaining({
    externalId: "withdraw001", courses: [expect.objectContaining({ slug, status: "published" })],
  }));
});

it("accepts the largest compact save request, including multibyte text, and refuses one extra byte", async () => {
  const slug = "size";
  await create(slug);
  const steps = Array.from({ length: 11 }, () => ({ ...task, id: randomUUID(), body: "a".repeat(9000) }));
  const data = { slug, revision: 1, draft: { ...draft(steps), description: "🌏" } };
  data.draft.description += "b".repeat(100 * 1024 - Buffer.byteLength(JSON.stringify(data)));
  const over = { ...data, draft: { ...data.draft, description: data.draft.description + "x" } };
  expect(guidedSave.safeParse(data).success).toBe(true);
  expect(await call("admin/guided-save", over)).toMatchObject(refused("INVALID_INPUT"));
  expect(await call("admin/guided-save", data)).toMatchObject({ status: "ok" });
  expect(guidedSave.safeParse(over).success).toBe(false);
});

it("rejects unrepresentable text with the field path before storing JSONB", async () => {
  await create("unicode");
  const result = await save("unicode", [{ ...task, body: "a\0b" }]);
  expect(result).toMatchObject({ ...refused("INVALID_INPUT"), errorMessage: expect.stringContaining("modules.0.steps.0.body") });
  const questions = [{ prompt: "Q", choices: ["a", "b"], hint: "\ud800", answer: 1 }];
  const quiz = await save("unicode", [{ ...task, rule: { method: "quiz", passCount: 1, questions } }]);
  expect(quiz).toMatchObject({ ...refused("INVALID_INPUT"), errorMessage: expect.stringContaining("questions.0.hint") });
});

it("checks methods and indices even on completed steps", async () => {
  const slug = "retries";
  const quiz = { method: "quiz", questions: [{ prompt: "Q", choices: ["a", "b"], answer: 0 }], passCount: 1 };
  await launch(slug, [task, { ...read, rule: quiz }]);
  await submit(slug, task.id, manual);
  const answer = { method: "quiz", answers: [0] };
  expect(await submit(slug, task.id, answer)).toMatchObject(refused("INVALID_INPUT"));
  await submit(slug, read.id, answer);
  expect(await submit(slug, read.id, { ...answer, answers: [2] })).toMatchObject(refused("INVALID_INPUT"));
  expect((await submit(slug, read.id, answer)).output.done).toBe(true);
});
