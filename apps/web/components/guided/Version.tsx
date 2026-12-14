import type { guidedAdminCourse, guidedAdminList } from "@asklog-lms/contracts";
import s from "./Builder.module.css";

export type Course = ReturnType<typeof guidedAdminCourse.parse>;
export type List = ReturnType<typeof guidedAdminList.parse>;

export function Version({ course }: { course: List["courses"][number] | Course }) {
  const { revision, publishedVersion } = course;
  if (!publishedVersion) return <>Draft {revision}</>;
  return <><span className={s.live}>Live v{publishedVersion}</span>{revision !== publishedVersion && ` · Draft ${revision}`}</>;
}
