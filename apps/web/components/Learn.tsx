"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PlayerView, type PlayerData } from "@/components/player/PlayerView";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { api } from "@/lib/api";
import { signInHref } from "@/lib/auth";
import { lessonsOf } from "@/lib/course";
import { progressWriterFor } from "@/lib/progressWriter";
import { courseHref, lessonHref } from "@/lib/links";
import type { Lesson, Section, SectionDetail } from "@/lib/types";
import { useLoad, type Loaded } from "@/lib/useLoad";
import { useViewer } from "@/lib/viewer";
import styles from "@/components/player/Player.module.css";

type LearnData =
  | { status: "missing" }
  | { status: "signed-out"; slug: string; lessonId: string; startAt?: number }
  /** `around`: the section whose stream, topic and watched list are read after it starts playing. */
  | { status: "ready"; data: PlayerData; around: Section | null };

/** How many sections of the same topic in other streams to offer. */
const RELATED = 3;

/** The answer when it came, null when it failed: what is around a section is extra. */
function settled<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

/**
 * What is around a section: its stream's sections, its main topic in other
 * streams, and what the learner has watched. It is read after the section
 * starts playing, each part on its own: a slow or failing one never holds
 * the player, and null leaves what the player already has.
 */
async function around(section: Section) {
  const topic = section.topics[0];
  const [stream, topicDetail, watched] = await Promise.allSettled([
    api.stream(section.video.id),
    topic ? api.topic(topic.slug) : null,
    api.watched(),
  ]);
  const others = (settled(topicDetail)?.sections ?? []).filter((s) => s.video.id !== section.video.id).slice(0, RELATED);
  return {
    streamSections: settled(stream)?.sections ?? null,
    related: topic && others.length > 0 ? { topic, sections: others } : undefined,
    watched: settled(watched),
  };
}

/** A section with the ones just before and after it, in order. */
function neighboursOf(section: SectionDetail): Section[] {
  return [section.previous, section, section.next].filter((s): s is Section => s !== null);
}

/** A course lesson: needs a signed-in learner, as progress belongs to an account. */
async function loadLesson(slug: string, lessonId: string, signedIn: boolean, startAt?: number): Promise<LearnData> {
  const course = await api.course(slug);
  const found = course && lessonsOf(course).find((entry) => entry.lesson.id === lessonId)?.lesson;
  if (!course || !found) return { status: "missing" };
  if (!signedIn) return { status: "signed-out", slug, lessonId, startAt };
  // The section's details and a course video's chapters are extra: the lesson plays without them.
  const [progress, details, video] = await Promise.all([
    api.courseProgress(slug),
    found.kind === "section" ? api.section(found.section.id).catch(() => null) : null,
    found.kind === "video" ? api.stream(found.video.id).catch(() => null) : null,
  ]);
  const lesson: Lesson =
    found.kind === "video" && found.chapters.length === 0 && video ? { ...found, chapters: video.chapters } : found;
  const own = lesson.kind === "section" ? lesson.section : null;
  return {
    status: "ready",
    data: {
      lesson,
      section: details ?? undefined,
      course: { detail: course, progress },
      startAt,
      // Until the stream's list comes, the section and the ones next to it.
      streamSections: details ? neighboursOf(details) : own ? [own] : [],
      watched: [],
    },
    around: details ?? own,
  };
}

/** A section on its own, from search, a topic or a shared link: open to everyone, signed in or not. */
async function loadSection(id: string, startAt?: number): Promise<LearnData> {
  const section = await api.section(id);
  if (!section) return { status: "missing" };
  const lesson: Lesson = { kind: "section", id: section.id, title: section.title, section };
  return {
    status: "ready",
    data: { lesson, section, startAt, streamSections: neighboursOf(section), watched: [] },
    around: section,
  };
}

/**
 * The player: `/learn?course=<slug>&lesson=<id>` for a course lesson, or
 * `/learn?section=<id>` for a section on its own. `t` starts it at a moment,
 * in seconds from the start of the video.
 */
export function Learn() {
  const params = useSearchParams();
  const slug = params.get("course");
  const lessonId = params.get("lesson");
  const sectionId = params.get("section");
  const t = Number(params.get("t") ?? Number.NaN);
  const startAt = Number.isFinite(t) && t >= 0 ? t : undefined;
  // A course lesson follows the live session: signing out (or in as someone
  // else) loads it again, and an answer for an earlier session never shows.
  const session = useViewer();
  const lessonMode = Boolean(slug && lessonId);
  const viewerId = session.status === "signed-in" ? session.viewer.id : null;
  const waiting = lessonMode && (session.status === "loading" || session.status === "unknown");
  const loaded = useLoad(
    async () => ({
      viewerId,
      // Nothing to load for a course lesson until the session is known.
      data: waiting
        ? null
        : await (slug && lessonId
            ? loadLesson(slug, lessonId, viewerId !== null, startAt)
            : sectionId
              ? loadSection(sectionId, startAt)
              : Promise.resolve<LearnData>({ status: "missing" })),
    }),
    [slug, lessonId, sectionId, startAt, viewerId, waiting],
  );
  const state: Loaded<LearnData> & { retry: () => void } =
    session.status === "unknown" && lessonMode
      ? { status: "error", error: null, retry: session.retry }
      : loaded.status === "error"
        ? loaded
        : loaded.status === "ready" && loaded.data.data && loaded.data.viewerId === viewerId
          ? { status: "ready", data: loaded.data.data, retry: loaded.retry }
          : { status: "loading", retry: loaded.retry };
  const ready = state.status === "ready" && state.data.status === "ready" ? state.data : undefined;
  // The extras, once the player is up; each answer belongs to one section.
  const target = ready?.around ?? null;
  const extras = useLoad(async () => ({ id: target?.id, value: target ? await around(target) : null }), [target?.id]);
  const extra = extras.status === "ready" && extras.data.id === target?.id ? extras.data.value : null;
  const data: PlayerData | undefined = ready && {
    ...ready.data,
    streamSections: extra?.streamSections ?? ready.data.streamSections,
    related: extra?.related,
    watched: extra?.watched ?? ready.data.watched,
  };
  // Progress as the learner changes it here, over one load of the lesson. It
  // belongs to that learner, lesson and load: an answer that comes back after
  // any of them changed is dropped, and a fresh load starts from the api's answer.
  const playing = `${viewerId ?? ""}/${slug ?? ""}/${lessonId ?? sectionId ?? ""}`;
  const base = ready?.data;
  const current = useRef({ playing, base });
  current.current = { playing, base };
  const [changed, setChanged] = useState<{ playing: string; base: PlayerData; course: NonNullable<PlayerData["course"]> }>();
  const course = changed && changed.playing === playing && changed.base === base ? changed.course : data?.course;

  // The learner's one writer for the page's lifetime: never closed on unmount,
  // so a save still on its way stays ahead of the next player's.
  // The writer follows the session itself (lib/progressWriter.ts), on every page.
  const writer = viewerId ? progressWriterFor(viewerId) : null;

  const title = ready?.data.lesson.title;
  useEffect(() => {
    if (title) document.title = `${title} · asklog learn`;
  }, [title]);

  if (state.status === "loading") {
    return (
      <main className={`container-wide ${styles.statePage}`}>
        <LoadingState label="Loading the player" />
      </main>
    );
  }
  if (state.status === "error") {
    return (
      <main className={`container-wide ${styles.statePage}`}>
        <ErrorState
          title="This did not load"
          actions={
            <Button variant="ink" onClick={state.retry}>
              Try again
            </Button>
          }
        >
          That is on us. Try again in a moment; search and topics still work.
        </ErrorState>
      </main>
    );
  }
  if (state.data.status === "missing") {
    return (
      <main className={`container-wide ${styles.statePage}`}>
        <EmptyState title="Nothing to play here" actions={<Button href="/">Search instead</Button>}>
          There is no lesson or section at this link. The course may have changed since it was shared.
        </EmptyState>
      </main>
    );
  }
  if (state.data.status === "signed-out") {
    const { slug: courseSlug, lessonId: id, startAt: at } = state.data;
    // A shared moment comes through sign-in with the learner.
    const back = at === undefined ? lessonHref(courseSlug, id) : `${lessonHref(courseSlug, id)}&t=${Math.floor(at)}`;
    return (
      <main className={`container-wide ${styles.statePage}`}>
        <EmptyState
          title="Sign in to follow this course"
          actions={
            <>
              <Button variant="ink" href={signInHref(back, "start-course")}>
                Sign in
              </Button>
              <Button href={courseHref(courseSlug)}>See the course</Button>
            </>
          }
        >
          Courses save your progress to your account.
        </EmptyState>
      </main>
    );
  }

  const playable = data!;
  const onDone = async (id: string, done: boolean): Promise<boolean> => {
    if (!course || !writer) return false;
    const at = current.current;
    // The page shows done as the api stored it, whatever was asked.
    const stored = await writer.mark(id, done);
    if (stored === null) return false;
    if (at.base && current.current.playing === at.playing && current.current.base === at.base) {
      const load = at.base;
      setChanged((previous) => {
        const from = previous && previous.playing === at.playing && previous.base === load ? previous.course : course;
        const rest = from.progress.done.filter((d) => d !== id);
        return { playing: at.playing, base: load, course: { ...from, progress: { ...from.progress, done: stored ? [...rest, id] : rest } } };
      });
    }
    // Saved as asked: only then does the player go on.
    return stored === done;
  };
  return (
    <main>
      <PlayerView
        // A new player for each lesson or section, so its time and end state start afresh.
        key={`${playable.course?.detail.slug ?? ""}/${playable.lesson.id}`}
        {...playable}
        course={course}
        onDone={onDone}
        // Only a course lesson has a place to save, and only for its learner.
        onPosition={playable.course && writer ? writer.position : undefined}
      />
    </main>
  );
}
