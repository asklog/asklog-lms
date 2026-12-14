import type { Metadata } from "next";
import { pageMetadata } from "@/lib/pageMetadata";
import { Topics } from "@/components/Topics";

export const metadata: Metadata = pageMetadata({
  title: "Topics",
  description: "Every topic the asklog streams teach, by area, each with its sections in order.",
  path: "/topics",
});

export default function Page() {
  return <Topics />;
}
