import type { Metadata } from "next";
import { Suspense } from "react";
import { pageMetadata } from "@/lib/pageMetadata";
import { SignIn } from "./SignIn";

export const metadata: Metadata = pageMetadata({ title: "Sign in", path: "/sign-in", noindex: true });

export default function SignInPage() {
  // SignIn reads the query string, which a static export only has in the browser.
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
