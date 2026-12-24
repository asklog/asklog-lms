"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { GuidedCourses } from "@/components/guided/GuidedCourses";
import { Button } from "@/components/ui/Button";

// Both editors live under the same admin session and Courses tab. Mount
// only the active editor so switching never fetches the other catalog.
export default function CourseLayout({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  const guided = params.get("type") === "guided";
  if (guided && params.get("slug")) return <GuidedCourses />;
  return (
    <>
      <nav aria-label="Course type" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 24 }}>
        <Button href="/admin/courses" size="sm" variant={guided ? "outline" : "ink"} aria-current={!guided && "page"}>
          Video courses
        </Button>
        <Button href="/admin/courses?type=guided" size="sm" variant={guided ? "ink" : "outline"} aria-current={guided && "page"}>
          Guided courses
        </Button>
      </nav>
      {guided ? <GuidedCourses /> : children}
    </>
  );
}
