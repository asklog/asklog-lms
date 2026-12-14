/**
 * The wire shape every api function answers with, shared by the api and its
 * clients so the two can never disagree about it.
 *
 * Transport success is always HTTP 200; whether the *call* succeeded is the
 * envelope's `status`. A client branches on `errorCode`, never on prose.
 */

/**
 * Stable refusal reasons a client may branch on. A closed set: adding a code
 * is a contract change, not a string any handler can introduce unnoticed.
 */
export const API_ERROR_CODES = [
  /** No one is signed in: sign in and call again. */
  "UNAUTHENTICATED",
  /** Signed in, but this account may not make the call. */
  "FORBIDDEN",
  /** The record does not exist, or is not the caller's to see. */
  "NOT_FOUND",
  /** The input does not match the function's schema; `errorMessage` says where. */
  "INVALID_INPUT",
  /** The change clashes with the record's current state (a name taken, a parent rejected); read it again first. */
  "CONFLICT",
  /** There is no function by that name. */
  "UNKNOWN_FUNCTION",
  /** Too many calls of this function in the last minute: wait, then call again. */
  "RATE_LIMITED",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export type Envelope<T = unknown> =
  | { status: "ok"; output: T }
  | { status: "error"; errorMessage: string; errorCode?: ApiErrorCode };

/** One call in a batch: `POST /api` with an array of these. */
export interface Call {
  function: string;
  data?: unknown;
}

/** Maximum UTF-8 JSON body size for one request (including a batch envelope). */
export const RPC_BODY_BYTES = 100 * 1024;

/** Most calls one `POST /api` batch may carry. */
export const MAX_BATCH_SIZE = 20;
