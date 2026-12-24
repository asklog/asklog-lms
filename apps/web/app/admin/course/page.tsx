import { Suspense } from "react";
import { CourseEditor } from "@/components/admin/CourseEditor";
import { LoadingState } from "@/components/ui/States";

export const metadata = { title: "Edit course · Admin" };

// The course comes from `?id=`: the site is a static export, with no page per course.
export default function AdminCoursePage() {
  return (
    <Suspense fallback={<LoadingState label="Loading the course" />}>
      <CourseEditor />
    </Suspense>
  );
}
