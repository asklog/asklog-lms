/**
 * The ingest's command line (src/scripts/ingest.ts) refuses what it cannot
 * run before touching the database, and a failure is reported by its root
 * cause, not a query with every parameter in it.
 */
import { describe, expect, it, vi } from "vitest";
import { errorMessage } from "../src/ingest/ingest.js";
import { main } from "../src/scripts/ingest.js";

describe("ingest script", () => {
  it.each([[[]], [["backfill"]], [["sync", "reconcile"]], [["reconcile", "--nightly", "--by", "subham"]], [["sync", "--by"]], [["sync", "--bad"]], [["check", "--nightly"]]])(
    "exits 64 with usage for %j",
    async (argv) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await main(argv)).toBe(64);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("usage:"));
      error.mockRestore();
    },
  );
});

describe("errorMessage", () => {
  it("is the innermost cause's message", () => {
    const query = new Error('Failed query: insert into "videos" ... params: <a whole description>', {
      cause: new Error('column "kind" of relation "videos" does not exist'),
    });
    expect(errorMessage(query)).toBe('column "kind" of relation "videos" does not exist');
    expect(errorMessage(new Error("feed down"))).toBe("feed down");
    expect(errorMessage("plain")).toBe("plain");
  });

  it("is never empty", () => {
    const refused = (address: string) => Object.assign(new Error(`connect ECONNREFUSED ${address}:5432`), { code: "ECONNREFUSED" });
    expect(errorMessage(new AggregateError([refused("::1"), refused("127.0.0.1")], ""))).toBe(
      "connect ECONNREFUSED ::1:5432; connect ECONNREFUSED 127.0.0.1:5432",
    );
    expect(errorMessage(Object.assign(new Error(""), { code: "ECONNRESET" }))).toBe("ECONNRESET");
    expect(errorMessage(new TypeError(""))).toBe("TypeError");
  });
});
