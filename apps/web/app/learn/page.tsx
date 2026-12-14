import { Suspense } from "react";
import { Learn } from "@/components/Learn";

export default function Page() {
  // useSearchParams needs a Suspense boundary in a static export.
  return (
    <Suspense>
      <Learn />
    </Suspense>
  );
}
