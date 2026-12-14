"use client";

import type { Viewer } from "./api";
import { useSession } from "./auth";
import { viewer as sampleViewer } from "./fixtures";
import { SAMPLE_DATA } from "./site";

/**
 * Who is looking, as a page that shows the learner's own data needs it. It
 * follows the session as it changes (signing out in the header clears it).
 * `unknown`: sign-in could not be asked, so the learner may be signed in.
 */
export type ViewerState =
  | { status: "loading" }
  | { status: "signed-in"; viewer: Viewer }
  | { status: "signed-out" }
  | { status: "unknown"; retry: () => void };

function useSessionViewer(): ViewerState {
  const session = useSession();
  if (session.status !== "signed-in") return session;
  const { id, name, email } = session.user;
  return { status: "signed-in", viewer: { id, name: name || email } };
}

const SAMPLE: ViewerState = { status: "signed-in", viewer: { id: "sample", ...sampleViewer } };

/** The sample build has no sign-in: its made-up learner is always there. */
function useSampleViewer(): ViewerState {
  return SAMPLE;
}

export const useViewer = SAMPLE_DATA ? useSampleViewer : useSessionViewer;
