import { afterEach, describe, expect, it, vi } from "vitest";
import { progressWriter, progressWriterFor, retireProgressWriter } from "@/lib/progressWriter";

/** An api whose requests the test answers one by one. */
function slowApi() {
  const calls: { what: string; settle: () => void; fail: () => void }[] = [];
  const request = (what: string) =>
    new Promise<void>((resolve, reject) => calls.push({ what, settle: resolve, fail: () => reject(new Error("down")) }));
  return {
    calls,
    api: {
      saveLessonPosition: vi.fn((id: string, seconds: number) => request(`position ${id} ${seconds}`)),
      markLesson: vi.fn((id: string, done: boolean) => request(`mark ${id} ${done}`).then(() => done)),
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("progressWriter", () => {
  it("sends one write at a time, in order, across lessons", async () => {
    const { api, calls } = slowApi();
    const writer = progressWriter(api);
    const first = writer.position("lesson-1", 100);
    await flush();
    const second = writer.position("lesson-2", 5);
    await flush();
    // The next lesson's place waits for the previous lesson's.
    expect(calls.map((c) => c.what)).toEqual(["position lesson-1 100"]);
    calls[0]!.settle();
    expect(await first).toBe(true);
    await flush();
    expect(calls.map((c) => c.what)).toEqual(["position lesson-1 100", "position lesson-2 5"]);
    calls[1]!.settle();
    expect(await second).toBe(true);
  });

  it("answers a mark with done as the api stored it, or null when it failed", async () => {
    const stored = vi.fn(async () => false);
    const writer = progressWriter({ saveLessonPosition: vi.fn(async () => undefined), markLesson: stored });
    expect(await writer.mark("lesson-1", true)).toBe(false);
    stored.mockRejectedValueOnce(new Error("down"));
    expect(await writer.mark("lesson-1", true)).toBeNull();
  });

  it("replaces only a place in the same lesson", async () => {
    const { api, calls } = slowApi();
    const writer = progressWriter(api);
    void writer.position("lesson-1", 10);
    await flush();
    void writer.position("lesson-1", 20);
    void writer.position("lesson-1", 25);
    // Another course's lesson keeps its own place.
    void writer.position("other-course-lesson", 5);
    for (let i = 0; i < 3; i++) {
      await flush();
      calls[i]?.settle();
    }
    await flush();
    expect(calls.map((c) => c.what)).toEqual([
      "position lesson-1 10",
      "position lesson-1 25",
      "position other-course-lesson 5",
    ]);
  });

  it("replaces a place still waiting with the newer one", async () => {
    const { api, calls } = slowApi();
    const writer = progressWriter(api);
    void writer.mark("lesson-1", true);
    await flush();
    const older = writer.position("lesson-2", 10);
    const newer = writer.position("lesson-2", 20);
    calls[0]!.settle();
    await flush();
    expect(calls.map((c) => c.what)).toEqual(["mark lesson-1 true", "position lesson-2 20"]);
    calls[1]!.settle();
    expect([await older, await newer]).toEqual([true, true]);
  });

  it("says when a write failed, and goes on with the next", async () => {
    const { api, calls } = slowApi();
    const writer = progressWriter(api);
    const failed = writer.mark("lesson-1", true);
    const next = writer.position("lesson-1", 30);
    await flush();
    calls[0]!.fail();
    expect(await failed).toBeNull();
    await flush();
    calls[1]!.settle();
    expect(await next).toBe(true);
  });

  it("starts nothing once closed", async () => {
    const { api, calls } = slowApi();
    const writer = progressWriter(api);
    void writer.position("lesson-1", 10);
    const dropped = writer.mark("lesson-1", true);
    await flush();
    writer.close();
    calls[0]!.settle();
    expect(await dropped).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("keeps a mark between the places around it", async () => {
    const { api, calls } = slowApi();
    const writer = progressWriter(api);
    void writer.position("lesson-6", 10);
    await flush();
    void writer.position("lesson-6", 20);
    void writer.mark("lesson-6", true);
    void writer.position("lesson-7", 5);
    for (let i = 0; i < 4; i++) {
      await flush();
      calls[i]?.settle();
    }
    await flush();
    expect(calls.map((c) => c.what)).toEqual([
      "position lesson-6 10",
      "position lesson-6 20",
      "mark lesson-6 true",
      "position lesson-7 5",
    ]);
  });
});

describe("progressWriterFor", () => {
  it("keeps one writer per learner, and closes it for the next learner", async () => {
    retireProgressWriter();
    const { api, calls } = slowApi();
    const a = progressWriterFor("a", api);
    expect(progressWriterFor("a", api)).toBe(a);
    void a.position("lesson-1", 10);
    const queued = a.mark("lesson-1", true);
    await flush();

    const b = progressWriterFor("b", api);
    expect(b).not.toBe(a);
    calls[0]!.settle();
    // What was queued for learner a is never sent with learner b's session.
    expect(await queued).toBeNull();
    expect(calls).toHaveLength(1);
    retireProgressWriter();
  });

  /** lib/auth and the writer, loaded afresh once `fetch` answers sign-out with `status`. */
  async function signOutAnswering(status: number) {
    const answer = new Response(JSON.stringify(status === 200 ? { success: true } : {}), {
      status,
      headers: { "content-type": "application/json" },
    });
    vi.stubGlobal("fetch", vi.fn(async () => answer));
    // The sign-in client reads `fetch` when it is made.
    vi.resetModules();
    return { auth: await import("@/lib/auth"), writers: await import("@/lib/progressWriter") };
  }

  it("is retired when the learner signs out, from any page", async () => {
    const { auth, writers } = await signOutAnswering(200);
    const { api, calls } = slowApi();
    const writer = writers.progressWriterFor("a", api);
    void writer.position("lesson-1", 10);
    const queued = writer.mark("lesson-1", true);
    await flush();
    expect(await auth.signOut()).toBe(true);
    calls[0]!.settle();
    expect(await queued).toBeNull();
    expect(calls).toHaveLength(1);
    expect(writers.progressWriterFor("a", api)).not.toBe(writer);
    writers.retireProgressWriter();
    vi.unstubAllGlobals();
  });

  it("stays usable when sign-out fails: the learner is still signed in", async () => {
    const { auth, writers } = await signOutAnswering(503);
    const { api, calls } = slowApi();
    const writer = writers.progressWriterFor("a", api);
    expect(await auth.signOut()).toBe(false);
    expect(writers.progressWriterFor("a", api)).toBe(writer);
    const marked = writer.mark("lesson-1", true);
    await flush();
    calls[0]!.settle();
    expect(await marked).toBe(true);
    writers.retireProgressWriter();
    vi.unstubAllGlobals();
  });

  describe("following the shared session", () => {
    /** The live build's writer and sign-in client, with the session answered by the test. */
    async function live() {
      vi.stubEnv("NEXT_PUBLIC_SAMPLE_DATA", "0");
      // The session fetch the subscription starts never answers: the test sets the state.
      vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
      vi.resetModules();
      const auth = await import("@/lib/auth");
      const writers = await import("@/lib/progressWriter");
      const atom = auth.authClient.$store.atoms.session!;
      const answer = (data: unknown, error: unknown = null) => atom.set({ ...atom.get(), data, error, isPending: false });
      return { writers, answer };
    }

    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    for (const [change, state] of [
      ["signs out", null],
      ["is replaced by another learner", { user: { id: "b" }, session: {} }],
    ] as const) {
      it(`retires the writer when the session ${change}, on any page`, async () => {
        const { writers, answer } = await live();
        const { api, calls } = slowApi();
        answer({ user: { id: "a" }, session: {} });
        const writer = writers.progressWriterFor("a", api);
        void writer.position("lesson-1", 10);
        const queued = writer.mark("lesson-1", true);
        await flush();
        answer(state);
        calls[0]!.settle();
        expect(await queued).toBeNull();
        expect(calls).toHaveLength(1);
        writers.retireProgressWriter();
      });
    }

    it("keeps the writer when the session could not be asked", async () => {
      const { writers, answer } = await live();
      const { api, calls } = slowApi();
      answer({ user: { id: "a" }, session: {} });
      const writer = writers.progressWriterFor("a", api);
      answer(null, { status: 503 });
      const marked = writer.mark("lesson-1", true);
      await flush();
      calls[0]!.settle();
      expect(await marked).toBe(true);
      writers.retireProgressWriter();
    });
  });
});

