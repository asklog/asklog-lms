import type { Metadata } from "next";
import { pageMetadata } from "@/lib/pageMetadata";
import { Courses } from "@/components/Courses";

export const metadata: Metadata = pageMetadata({
  title: "Courses",
  description: "Courses stitched together from the asklog streams, section by section, in order.",
  path: "/courses",
});

export default function Page() {
  return <Courses />;
}
