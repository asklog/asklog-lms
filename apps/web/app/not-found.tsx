import type { Metadata } from "next";
import { StatusPage } from "@/components/StatusPage";
import { pageMetadata } from "@/lib/pageMetadata";

export const metadata: Metadata = pageMetadata({ title: "Not found", path: "/404", noindex: true });

/** The static export's 404.html. */
export default function NotFound() {
  return (
    <StatusPage code="404" title="Nothing at this link">
      <p>It may have moved, or the address has a typo. The minute you want is probably one search away.</p>
    </StatusPage>
  );
}
