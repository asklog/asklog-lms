"use client";

import type { AdminSessionOutput } from "@asklog-lms/contracts";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { AdminError, adminCall, failureText, onAdminRefusal } from "@/lib/admin";
import { authClient, signInHref, useSession } from "@/lib/auth";
import { SAMPLE_DATA } from "@/lib/site";
import { useLoad } from "@/lib/useLoad";

const checking = <LoadingState label="Checking your account" rows={2} />;

export function AdminGate({ children }: { children: ReactNode }) {
  if (SAMPLE_DATA) {
    return (
      <EmptyState title="Admin is unavailable in the sample site" actions={<Button href="/">Go to the home page</Button>}>
        The sample site has no streamer account.
      </EmptyState>
    );
  }
  return <LiveAdmin>{children}</LiveAdmin>;
}

/** The header can sign out or switch accounts without unmounting this layout. */
function LiveAdmin({ children }: { children: ReactNode }) {
  const session = useSession();
  if (session.status === "loading") return checking;
  if (session.status === "signed-out") return <SignIn />;
  if (session.status === "unknown") {
    return (
      <ErrorState title="Could not check your account" actions={<Button onClick={session.retry}>Try again</Button>}>
        Check your connection and try again.
      </ErrorState>
    );
  }
  return (
    <CheckAdmin key={session.user.id} userId={session.user.id}>
      {children}
    </CheckAdmin>
  );
}

/** Only mount the pages after the API has authorized this specific account. */
function CheckAdmin({ userId, children }: { userId: string; children: ReactNode }) {
  const session = useLoad(() => adminCall<AdminSessionOutput>("session"), [userId]);
  useEffect(() => onAdminRefusal(session.retry), [session.retry]);
  if (session.status === "loading") return checking;
  if (session.status === "ready" && session.data?.role === "admin" && session.data.id === userId) return children;

  const error = session.status === "error" ? session.error : undefined;
  if (error instanceof AdminError && error.code === "UNAUTHENTICATED") return <RefreshSession retry={session.retry} />;
  if (session.status === "ready" || (error instanceof AdminError && error.code === "FORBIDDEN")) {
    return (
      <EmptyState title="This area is for the streamer only" actions={<Button href="/">Go to the home page</Button>}>
        You are signed in, but this account cannot open the admin.
      </EmptyState>
    );
  }
  return (
    <ErrorState title="The admin could not load" actions={<Button onClick={session.retry}>Try again</Button>}>
      {failureText(error)}
    </ErrorState>
  );
}

// Sign-in redirects a cached user straight back here. Only LiveAdmin may
// offer that link, once the shared session actually reports signed-out.
function RefreshSession({ retry }: { retry: () => void }) {
  const { refetch } = authClient.useSession();
  const refresh = useLoad(() => refetch(), [refetch]);
  if (refresh.status === "loading") return checking;
  return (
    <ErrorState title="Could not verify your session" actions={<Button onClick={retry}>Try again</Button>}>
      Check your connection and try again.
    </ErrorState>
  );
}

function SignIn() {
  const path = usePathname();
  const query = useSearchParams().toString();
  return (
    <EmptyState
      title="Sign in to open the admin"
      actions={
        <Button variant="ink" href={signInHref(query ? `${path}?${query}` : path)}>
          Sign in
        </Button>
      }
    >
      The admin is for the streamer&apos;s account.
    </EmptyState>
  );
}
