import { MAX_BATCH_SIZE, RPC_BODY_BYTES } from "@asklog-lms/contracts";
import express, { Router, type ErrorRequestHandler, type Request } from "express";
import { z } from "zod";
import { executeFunction } from "./execute.js";
import type { AnyApiFunction, Caller, Envelope, RequestContext } from "./types.js";

const callSchema = z.object({
  function: z.string().min(1).max(64),
  data: z.unknown().optional(),
});

/** `group/name`, lowercase kebab-case on both sides. */
const FUNCTION_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;

export type Registry = Map<string, AnyApiFunction>;

export function buildRegistry(functions: AnyApiFunction[]): Registry {
  const registry: Registry = new Map();
  for (const fn of functions) {
    if (!FUNCTION_NAME_PATTERN.test(fn.name)) throw new Error(`Invalid function name: "${fn.name}"`);
    if (registry.has(fn.name)) throw new Error(`Duplicate function name: "${fn.name}"`);
    registry.set(fn.name, fn);
  }
  return registry;
}

export function dispatchCall(registry: Registry, name: string, data: unknown, ctx: RequestContext): Promise<Envelope> {
  const fn = registry.get(name);
  if (fn) return executeFunction(fn, data, ctx);
  return Promise.resolve({
    status: "error",
    // Echo only names that look like names, so arbitrary input is not reflected.
    errorMessage: FUNCTION_NAME_PATTERN.test(name) ? `Unknown function: ${name}` : "Unknown function.",
    errorCode: "UNKNOWN_FUNCTION",
  });
}

/** `POST /api`: one `{ function, data }` call, or an array of up to MAX_BATCH_SIZE. */
export async function handleBatch(registry: Registry, body: unknown, ctx: RequestContext): Promise<Envelope | Envelope[]> {
  const single = callSchema.safeParse(body);
  if (single.success) return dispatchCall(registry, single.data.function, single.data.data, ctx);
  const batch = z.array(callSchema).max(MAX_BATCH_SIZE).safeParse(body);
  if (batch.success) return Promise.all(batch.data.map((call) => dispatchCall(registry, call.function, call.data, ctx)));
  return {
    status: "error",
    errorMessage: `Expected { "function": string, "data"?: unknown } or an array of at most ${MAX_BATCH_SIZE} such calls.`,
    errorCode: "INVALID_INPUT",
  };
}

/** Finds who is signed in on a request; the auth module supplies it. */
export type ResolveCaller = (req: Request) => Promise<Caller | null>;

/**
 * The function-call routes: `POST /<group>/<name>` with the input as the JSON
 * body, and `POST /api` for a call or a batch. Every answer is HTTP 200 with
 * an envelope; only a body that is not JSON gets a 400.
 */
export function rpcRouter(registry: Registry, resolveCaller: ResolveCaller): Router {
  const router = Router();
  // Parsed per route, so other routers (better-auth reads its own body) see the raw request.
  const json = express.json({ limit: RPC_BODY_BYTES });
  /**
   * Who is signed in, or undefined when that cannot be told (the session
   * store is down): then no function runs, and the caller hears only
   * "Internal error", as for any other failure on our side.
   */
  const context = async (req: Request): Promise<RequestContext | undefined> => {
    try {
      // req.ip is the client's address: the app trusts the one proxy in front of it (app.ts).
      return { caller: await resolveCaller(req), client: req.ip };
    } catch (error) {
      console.error("[rpc] Could not resolve the caller", error instanceof Error ? error.name : typeof error);
      return undefined;
    }
  };

  router.post("/api", json, async (req, res) => {
    const ctx = await context(req);
    res.json(ctx ? await handleBatch(registry, req.body, ctx) : INTERNAL_ERROR);
  });
  router.post("/:group/:name", json, async (req, res) => {
    const name = `${req.params.group}/${req.params.name}`;
    // Look the function up before the session, so an unknown name costs no database read.
    if (!registry.has(name)) {
      res.json(await dispatchCall(registry, name, undefined, { caller: null }));
      return;
    }
    const ctx = await context(req);
    res.json(ctx ? await dispatchCall(registry, name, req.body, ctx) : INTERNAL_ERROR);
  });
  router.use(badBody);
  return router;
}

const INTERNAL_ERROR: Envelope = { status: "error", errorMessage: "Internal error" };

/** A body that is not JSON (or is too large) gets a 400, still as an envelope. */
const badBody: ErrorRequestHandler = (error, _req, res, next) => {
  const status = (error as { status?: number }).status;
  if (status !== 400 && status !== 413) return next(error);
  const errorMessage = status === 413 ? "The request is too large." : "The request body is not JSON.";
  res.status(status).json({ status: "error", errorMessage, errorCode: "INVALID_INPUT" } satisfies Envelope);
};
