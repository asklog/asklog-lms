import { Suspense } from "react";
import { Course } from "@/components/Course";

export default function Page() {
  // useSearchParams needs a Suspense boundary in a static export.
  return (
    <Suspense>
      <Course />
    </Suspense>
  );
}
