import type { CourseCardData } from "@/components/ui/CourseCard";
import type { CourseProgress, CourseSummary, LessonState } from "./types";

/** A course card's data: one strip cell per module, done when all its lessons are. */
export function courseCard(course: CourseSummary, progress?: CourseProgress): CourseCardData {
  const modules: LessonState[] = course.modules.map((m, i) =>
    progress && (progress.doneByModule[i] ?? 0) >= m.lessonCount ? "done" : "todo",
  );
  return {
    slug: course.slug,
    title: course.title,
    summary: course.summary,
    coverYoutubeId: course.coverVideoId,
    coverUrl: course.coverUrl,
    lessonCount: course.lessonCount,
    durationSeconds: course.durationSeconds,
    streamCount: course.streamCount,
    videoCount: course.videoCount,
    modules,
    done: progress?.done,
    total: progress?.total ?? course.lessonCount,
  };
}
