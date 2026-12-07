"use client";

import type { AdminSessionOutput } from "@asklog-lms/contracts";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { AdminError, adminCall, failureText } from "@/lib/admin";
import { useLoad } from "@/lib/useLoad";

/**
 * Shows the admin only to the admin. It asks the api (`admin/session`),
 * which decides; anyone else sees a sign-in prompt or a refusal, and no
 * admin call they could make would answer them either.
 */
export function AdminGate({ children }: { children: ReactNode }) {
  const path = usePathname();
  const session = useLoad(() => adminCall<AdminSessionOutput>("session"), []);

  if (session.status === "loading") return <LoadingState label="Checking your account" rows={2} />;
  if (session.status === "ready") return children;

  const code = session.error instanceof AdminError ? session.error.code : undefined;
  if (code === "UNAUTHENTICATED") {
    return (
      <EmptyState
        title="Sign in to open the admin"
        actions={
          <Button variant="ink" href={`/sign-in?next=${encodeURIComponent(path)}`}>
            Sign in
          </Button>
        }
      >
        The admin is for the streamer&apos;s account.
      </EmptyState>
    );
  }
  if (code === "FORBIDDEN") {
    return (
      <EmptyState title="This area is for the streamer only" actions={<Button href="/">Go to the home page</Button>}>
        You are signed in, but this account cannot open the admin.
      </EmptyState>
    );
  }
  return (
    <ErrorState title="The admin could not load" actions={<Button onClick={session.retry}>Try again</Button>}>
      {failureText(session.error)}
    </ErrorState>
  );
}
