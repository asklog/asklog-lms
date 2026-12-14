import type { Metadata } from "next";
import { Home } from "@/components/Home";
import { pageMetadata } from "@/lib/pageMetadata";

export const metadata: Metadata = pageMetadata({ path: "/" });

export default function Page() {
  return <Home />;
}
