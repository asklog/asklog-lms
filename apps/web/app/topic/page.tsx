import type { Metadata } from "next";
import { Suspense } from "react";
import { Topic } from "@/components/Topic";
import { pageMetadata } from "@/lib/pageMetadata";

// The topic is in the address (?slug=), so the page names itself once loaded.
export const metadata: Metadata = pageMetadata({ title: "Topic" });

export default function Page() {
  // useSearchParams needs a Suspense boundary in a static export.
  return (
    <Suspense>
      <Topic />
    </Suspense>
  );
}
