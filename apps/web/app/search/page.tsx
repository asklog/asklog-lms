import type { Metadata } from "next";
import { pageMetadata } from "@/lib/pageMetadata";
import { Suspense } from "react";
import { Search } from "@/components/Search";

// Result lists are endless and thin; the topics they lead to are what to index.
export const metadata: Metadata = pageMetadata({ title: "Search", noindex: true });

export default function Page() {
  // useSearchParams needs a Suspense boundary in a static export.
  return (
    <Suspense>
      <Search />
    </Suspense>
  );
}
