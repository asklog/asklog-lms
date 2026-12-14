import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGN_IN_METHODS_DEADLINE_MS, safeNext, signInHref, signInMethods } from "@/lib/auth";

describe("safeNext", () => {
  it("keeps a path on this site", () => {
    expect(safeNext("/courses/postgres?lesson=3")).toBe("/courses/postgres?lesson=3");
  });

  it("returns the path as the browser would resolve it", () => {
    expect(safeNext("/courses/../search?q=pg#top")).toBe("/search?q=pg#top");
  });

  it("refuses what a browser would resolve to another site", () => {
    for (const next of ["/\t/evil.example", "/\n/evil.example", "/\\\\evil.example", "/%5C/evil.example/x"]) {
      const kept = safeNext(next);
      expect(new URL(kept, "https://learn.asklog.ai").origin).toBe("https://learn.asklog.ai");
    }
    expect(safeNext("/\t/evil.example")).toBe("/");
  });

  it("refuses a path that normalizes to another site", () => {
    const attempts = [
      "//evil.example",
      "/\\evil.example",
      "/.//evil.example/x",
      "/./\\evil.example",
      "/x/..//evil.example",
      "/%2e//evil.example",
      "/%2E%2E//evil.example",
      "/%2F%2Fevil.example",
      "/%5C%5Cevil.example",
    ];
    for (const next of attempts) {
      const kept = safeNext(next);
      expect(kept.startsWith("//"), next).toBe(false);
      expect(new URL(kept, "https://learn.asklog.ai").origin, next).toBe("https://learn.asklog.ai");
    }
    expect(safeNext("/.//evil.example/x")).toBe("/");
  });

  it("sends anything else home", () => {
    for (const next of [null, undefined, "", "courses", "https://evil.example", "//evil.example", "/\\evil.example"]) {
      expect(safeNext(next)).toBe("/");
    }
  });
});

describe("signInHref", () => {
  it("carries where to return and why", () => {
    expect(signInHref("/courses/postgres", "start-course")).toBe(
      "/sign-in?next=%2Fcourses%2Fpostgres&intent=start-course",
    );
  });

  it("never carries another site", () => {
    expect(signInHref("//evil.example")).toBe("/sign-in?next=%2F");
  });
});

describe("signInMethods", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function answering(response: () => Response) {
    const fetch = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  it("reads which ways are on, without the session cookie", async () => {
    const on = { github: false, google: true, email: true };
    const fetch = answering(() => Response.json(on));
    expect(await signInMethods()).toEqual({ status: "known", methods: on });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/auth\/methods$/),
      expect.objectContaining({ credentials: "omit" }),
    );
  });

  it("reads what an api from before /auth/methods answers", async () => {
    answering(() => Response.json({ message: "Not found" }, { status: 404 }));
    expect(await signInMethods()).toEqual({ status: "unknown" });
    answering(() => Response.json({ error: "sign_in_unavailable" }, { status: 503 }));
    expect(await signInMethods()).toEqual({
      status: "known",
      methods: { github: false, google: false, email: false },
    });
  });

  it("is unreachable when the api fails in a way worth trying again", async () => {
    answering(() => new Response("Bad Gateway", { status: 502 }));
    expect(await signInMethods()).toEqual({ status: "unreachable" });
    answering(() => new Response("Service Unavailable", { status: 503 }));
    expect(await signInMethods()).toEqual({ status: "unreachable" });
    answering(() => Response.json({ github: "yes" }));
    expect(await signInMethods()).toEqual({ status: "unreachable" });
  });

  it("is unreachable without a connection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    expect(await signInMethods()).toEqual({ status: "unreachable" });
  });

  it("gives up at the deadline when the api does not answer", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      ),
    );
    const methods = signInMethods();
    await vi.advanceTimersByTimeAsync(SIGN_IN_METHODS_DEADLINE_MS);
    expect(await methods).toEqual({ status: "unreachable" });
  });
});
