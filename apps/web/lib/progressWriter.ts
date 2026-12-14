// The learner's progress writes, as docs/design.md ("Progress writes")
// settles them. The place to resume is best effort, last write wins: the
// writer sends one request at a time, in order, and a waiting place is
// replaced by a newer one in the same lesson. Done or not is set to an
// explicit state, and pages show the state the api answers. There is one
// writer per learner; it is retired when their session ends or changes, and
// a retired writer sends nothing more.

import { api, type Api } from "./api";
import { authClient } from "./auth";
import { SAMPLE_DATA } from "./site";

export interface ProgressWriter {
  /**
   * Saves where the learner is, in seconds from the start of the video. A
   * place in the same lesson still waiting its turn is replaced by the newer
   * one. Resolves true once that place (or a newer one) is saved, false when
   * it failed or was dropped.
   */
  position(lessonId: string, seconds: number): Promise<boolean>;
  /**
   * Sets a lesson done or not, after every write before it and before every
   * write after it. Resolves whether it is done as the api stored it, or null
   * when the write failed or was dropped.
   */
  mark(lessonId: string, done: boolean): Promise<boolean | null>;
  /** Drops the writes that have not started; the learner's session ended or changed. */
  close(): void;
}

export function progressWriter(target: Pick<Api, "saveLessonPosition" | "markLesson">): ProgressWriter {
  let tail: Promise<unknown> = Promise.resolve();
  let closed = false;
  let waiting: { lessonId: string; seconds: number; saved: Promise<boolean> } | undefined;

  /** Runs `write` after every write before it; its answer, or null when it failed or was dropped. */
  const run = <T>(write: () => Promise<T>): Promise<T | null> => {
    const turn = tail.then(async () => {
      if (closed) return null;
      try {
        return await write();
      } catch {
        return null;
      }
    });
    tail = turn;
    return turn;
  };

  return {
    position(lessonId, seconds) {
      if (waiting?.lessonId === lessonId) {
        waiting.seconds = seconds;
        return waiting.saved;
      }
      const entry = { lessonId, seconds, saved: Promise.resolve(false) };
      entry.saved = run(async () => {
        // From here a newer place queues behind this request.
        if (waiting === entry) waiting = undefined;
        await target.saveLessonPosition(entry.lessonId, entry.seconds);
        return true;
      }).then((saved) => saved === true);
      waiting = entry;
      return entry.saved;
    },
    mark(lessonId, done) {
      // A mark is a barrier: a place asked for after it queues behind it,
      // rather than joining a place queued before it.
      waiting = undefined;
      return run(() => target.markLesson(lessonId, done));
    },
    close() {
      closed = true;
      waiting = undefined;
    },
  };
}

let current: { learner: string; writer: ProgressWriter } | undefined;

/**
 * The writer for `learner`, the same one for as long as they stay signed in,
 * so a write still on its way always goes before the next player's. A new
 * learner closes the previous writer: nothing queued for them is sent with
 * the new session.
 */
export function progressWriterFor(learner: string, target: Pick<Api, "saveLessonPosition" | "markLesson"> = api): ProgressWriter {
  followSession();
  if (current?.learner !== learner) {
    current?.writer.close();
    current = { learner, writer: progressWriter(target) };
  }
  return current.writer;
}

/** Retires the current writer: the learner's session ended or changed. Nothing it still holds is sent. */
export function retireProgressWriter(): void {
  current?.writer.close();
  current = undefined;
}

/** The shared session as sign-in's client keeps it, for every page. */
interface SessionState {
  data: { user: { id: string } } | null;
  error: { status?: number } | null;
  isPending: boolean;
}

let following = false;

/**
 * Follows the shared session from the first writer on, whichever page is
 * open: when it answers signed out, or signed in as someone else, the writer
 * is retired and nothing it still holds is sent. A session that could not be
 * asked (offline, sign-in down) leaves it as it is. The sample build has no
 * sign-in to follow.
 */
function followSession(): void {
  if (following || SAMPLE_DATA || typeof window === "undefined") return;
  const session = authClient.$store.atoms.session;
  if (!session) return;
  following = true;
  session.subscribe((state: SessionState) => {
    if (!current || state.isPending) return;
    if (state.error && state.error.status !== 401) return;
    if ((state.data?.user.id ?? null) !== current.learner) retireProgressWriter();
  });
}

