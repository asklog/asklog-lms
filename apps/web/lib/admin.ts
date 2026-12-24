/*
 * The streamer's admin calls (`admin/*` on the api). Every one goes with the
 * sign-in cookie, and the api checks on each call that the caller is the
 * admin: what these pages show or hide is for the experience, never the
 * guard.
 */
import { createApiClient, type CallApi } from "@asklog-lms/contracts";
import { API_URL, SAMPLE_DATA } from "./site";

/** A refusal or a failure to reach the api; `code` is the envelope's errorCode, or "unreachable". */
export class AdminError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AdminError";
  }
}

// A session can expire or lose its admin role while a page is open.
const access = new EventTarget();

export function onAdminRefusal(recheck: () => void) {
  access.addEventListener("refused", recheck);
  return () => access.removeEventListener("refused", recheck);
}

let client: CallApi | undefined;

/** Calls `admin/<fn>` and answers its output, or throws an AdminError. */
export async function adminCall<T>(fn: string, input: object = {}): Promise<T> {
  if (SAMPLE_DATA) throw new AdminError("FORBIDDEN", "Admin is unavailable in the sample site.");
  client ??= createApiClient({ baseUrl: API_URL, credentials: "include" });
  const result = await client<T>(`admin/${fn}`, input);
  if (result.ok) return result.output;
  if (fn !== "session" && (result.code === "UNAUTHENTICATED" || result.code === "FORBIDDEN")) {
    access.dispatchEvent(new Event("refused"));
  }
  throw new AdminError(result.code ?? result.kind, result.message);
}

/** The words to show for a failed call: the api's own for a refusal, a plain line otherwise. */
export function failureText(error: unknown): string {
  if (error instanceof AdminError) {
    return error.code === "unreachable" ? "The api could not be reached. Check the connection and try again." : error.message;
  }
  return "Something went wrong. Try again.";
}
