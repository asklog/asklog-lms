"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/States";
import { signInHref, useSession, type SessionUser, type SignInIntent } from "@/lib/auth";

interface RequireSignInProps {
  /** Rendered with the signed-in learner. */
  children: (user: SessionUser) => ReactNode;
  /** Shown while the session loads (and for the moment before a redirect). */
  fallback?: ReactNode;
  intent?: SignInIntent;
}

/**
 * Renders its children only for a signed-in learner; anyone the api says is
 * signed out goes to the sign-in page and comes back here afterwards. When the
 * api cannot be asked, the learner may be signed in, so it offers a retry
 * instead. The api checks every request on its own, so this guards the
 * experience, not the data.
 */
export function RequireSignIn({ children, fallback = null, intent }: RequireSignInProps) {
  const session = useSession();
  const router = useRouter();
  const path = usePathname();
  const signedOut = session.status === "signed-out";

  useEffect(() => {
    if (signedOut) router.replace(signInHref(path + window.location.search, intent));
  }, [signedOut, router, path, intent]);

  if (session.status === "signed-in") return children(session.user);
  if (session.status === "unknown") {
    return (
      <ErrorState
        title="Could not check that you are signed in"
        actions={
          <Button variant="outline" onClick={session.retry}>
            Try again
          </Button>
        }
      >
        <p>asklog learn could not be reached. Check your connection, then try again.</p>
      </ErrorState>
    );
  }
  return fallback;
}
