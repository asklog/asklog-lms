"use client";

import type { SignInMethods } from "@asklog-lms/contracts";
import { formatTimecode, plural } from "@asklog-lms/design";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Logo } from "@/components/ui/Logo";
import { SegmentRibbon, type RibbonSegment } from "@/components/ui/Ribbon";
import { Skeleton } from "@/components/ui/States";
import { VideoThumb } from "@/components/ui/VideoThumb";
import { api } from "@/lib/api";
import { streamName } from "@/lib/course";
import { sectionLength } from "@/lib/sections";
import type { Section, StreamDetail } from "@/lib/types";
import { newestWithSections } from "@/lib/streams";
import { useLoad } from "@/lib/useLoad";
import { authClient, safeNext, signInMethods, useSession, type SignInIntent } from "@/lib/auth";
import styles from "./SignIn.module.css";

type Provider = "github" | "google";
type Pending = Provider | "email" | null;

const COPY: Record<SignInIntent | "default", { title: string; back: string }> = {
  "start-course": { title: "Sign in to start the course", back: "You come back to where you pressed Start course." },
  "mark-done": { title: "Sign in to save your progress", back: "You come back to the lesson you marked done." },
  default: { title: "Sign in to asklog learn", back: "You come back to the page you were on." },
};

/** Why the api sent the learner back here, in words (better-auth's error codes). */
export function describeError(code: string): string {
  switch (code.toUpperCase()) {
    case "INVALID_TOKEN":
    case "EXPIRED_TOKEN":
    case "ATTEMPTS_EXCEEDED":
      return "That sign-in link has expired or was already used. Send yourself a new one.";
    case "ACCESS_DENIED":
      return "Sign-in was cancelled. Pick a way to sign in when you are ready.";
    case "EMAIL_NOT_FOUND":
      return "That account did not share an email address. Try another way to sign in.";
    case "PROVIDER_NOT_FOUND":
    case "OAUTH_PROVIDER_NOT_FOUND":
      return "That way of signing in is not available right now. Try another.";
    case "EMAIL_NOT_VERIFIED":
      return "That account's email address is not verified there. Verify it with them, or sign in with an emailed link.";
    case "ACCOUNT_NOT_LINKED":
      return "This email address already has an account here, and that account has not verified it there. Sign in with an emailed link instead.";
    default:
      return "Sign-in did not finish. Try again.";
  }
}

/** What the page offers when the api answers without saying which ways are on: every one, and a failed attempt says why. */
const EVERY_METHOD: SignInMethods = { github: true, google: true, email: true };

/** A request that never got an answer: the connection dropped or the api is unreachable. */
const NO_ANSWER = { status: 0 };

/** What went wrong with a request to the api, in words. */
function describeFailure(error: { status: number; message?: string }): string {
  if (error.status === 429) return "Too many sign-in attempts. Wait a few minutes and try again.";
  if (error.status === 503) return "Sign-in is not available right now. Try again later.";
  if (error.status === 404) return "That way of signing in is not available right now. Try another.";
  if (error.status === 0) return "Could not reach asklog learn. Check your connection and try again.";
  return error.message || "Something went wrong. Try again.";
}

export function SignIn() {
  const params = useSearchParams();
  const router = useRouter();
  const signedIn = useSession().status === "signed-in";
  const next = safeNext(params.get("next"));
  const intent = params.get("intent");
  const copy = COPY[intent === "start-course" || intent === "mark-done" ? intent : "default"];

  const [pending, setPending] = useState<Pending>(null);
  const [failure, setFailure] = useState<string | null>(() => {
    const code = params.get("error");
    return code ? describeError(code) : null;
  });
  // Which ways of signing in are on: undefined while the api is asked, null when it could not be reached.
  const [methods, setMethods] = useState<SignInMethods | null>();
  const [asking, setAsking] = useState(true);
  const askedFor = useRef(0);
  // After Try again the button goes away, so focus moves to the heading of what replaced it.
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const retried = useRef(false);
  // Counts answers, so focus moves even when trying again ends where it started.
  const [answers, setAnswers] = useState(0);
  useEffect(() => {
    if (!retried.current) return;
    retried.current = false;
    panelHeading.current?.focus();
  }, [answers]);
  const askForMethods = useCallback(async () => {
    const ask = ++askedFor.current;
    setAsking(true);
    const answer = await signInMethods();
    if (ask !== askedFor.current) return;
    setAsking(false);
    setAnswers((n) => n + 1);
    setMethods(answer.status === "known" ? answer.methods : answer.status === "unknown" ? EVERY_METHOD : null);
  }, []);
  useEffect(() => {
    void askForMethods();
    return () => {
      askedFor.current++;
    };
  }, [askForMethods]);
  const social = methods ? methods.github || methods.google : false;
  const closed = methods && !social && !methods.email;

  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);

  // The button that had focus goes away when the form and the confirmation
  // swap, so focus follows: to the confirmation's heading, or back to the field.
  const sentHeading = useRef<HTMLHeadingElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const swapped = useRef(false);
  // Counts email requests; "Use a different email" moves it on, so a send
  // still in flight from before cannot bring the old confirmation back.
  const request = useRef(0);
  useEffect(() => {
    if (!swapped.current) return;
    (sentTo ? sentHeading : emailInput).current?.focus();
  }, [sentTo]);

  // Signed in already, or just now in another tab: carry on.
  useEffect(() => {
    if (signedIn) router.replace(next);
  }, [signedIn, router, next]);

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const returnTo = origin + next;
  // Back here, with the same destination, if the provider or link fails.
  const errorTo = `${origin}/sign-in?${new URLSearchParams({ next, ...(intent && { intent }) })}`;

  async function withProvider(provider: Provider) {
    setFailure(null);
    setPending(provider);
    // On success the browser leaves for GitHub or Google; only a failure returns.
    const { error } = await authClient.signIn
      .social({ provider, callbackURL: returnTo, errorCallbackURL: errorTo })
      .catch(() => ({ error: NO_ANSWER }));
    if (error) {
      setFailure(describeFailure(error));
      setPending(null);
    }
  }

  async function sendLink(event?: FormEvent) {
    event?.preventDefault();
    const address = email.trim();
    setFailure(null);
    setPending("email");
    const sent = ++request.current;
    const { error } = await authClient.signIn
      .magicLink({ email: address, callbackURL: returnTo, errorCallbackURL: errorTo })
      .catch(() => ({ error: NO_ANSWER }));
    if (sent !== request.current) return;
    setPending(null);
    if (error) {
      setFailure(describeFailure(error));
      return;
    }
    swapped.current = true;
    setSentTo(address);
  }

  return (
    <main className={styles.page}>
      <section className={styles.story} data-theme="dark" aria-label="About asklog learn">
        <Logo />
        <div className={styles.pitch}>
          <h1 className={`t-display ${styles.headline}`}>
            Hours of live coding.
            <br />
            The minute you need.
          </h1>
          <p className={styles.lede}>
            Search Subham&apos;s live streams by topic and jump straight to the part where it is built, broken and
            fixed. Follow a course and your place is saved across every stream it draws from.
          </p>
          <Example />
        </div>
        <p className={`t-mono ${styles.domain}`}>learn.asklog.ai</p>
      </section>

      <section className={styles.panel}>
        <div className={styles.form}>
          {sentTo ? (
            <div role="status">
              <span className={styles.sentIcon} aria-hidden="true">
                <Icon name="mail" size={22} />
              </span>
              <h2 ref={sentHeading} tabIndex={-1} className={`t-h2 ${styles.title}`}>
                Check your email
              </h2>
              <p className={styles.intro}>
                We sent a sign-in link to <strong className={styles.address}>{sentTo}</strong>. It works once and
                expires in 15 minutes. You can close this tab; the link opens asklog learn where you left off.
              </p>
              {failure && (
                <p className={styles.failure} role="alert">
                  <Icon name="alert" size={18} />
                  {failure}
                </p>
              )}
              <div className={styles.sentActions}>
                <Button variant="soft" block onClick={() => sendLink()} disabled={pending !== null}>
                  {pending === "email" ? "Sending…" : "Send it again"}
                </Button>
                <Button
                  variant="ghost"
                  block
                  onClick={() => {
                    request.current++;
                    swapped.current = true;
                    setPending(null);
                    setSentTo(null);
                    setFailure(null);
                  }}
                >
                  Use a different email
                </Button>
              </div>
            </div>
          ) : methods === null ? (
            <>
              <h2 ref={panelHeading} tabIndex={-1} className={`t-h2 ${styles.title}`}>
                Can&apos;t reach sign-in right now
              </h2>
              <p className={styles.intro}>
                Search and every section are open without an account. Check your connection, then try again.
              </p>
              <Button
                variant="ink"
                block
                disabled={asking}
                onClick={() => {
                  retried.current = true;
                  void askForMethods();
                }}
              >
                {asking ? "Trying again…" : "Try again"}
              </Button>
            </>
          ) : closed ? (
            <>
              <h2 ref={panelHeading} tabIndex={-1} className={`t-h2 ${styles.title}`}>
                Sign-in is not open yet
              </h2>
              <p className={styles.intro}>
                Search and every section are open without an account. Signing in will save course progress once it
                opens.
              </p>
              <Link href={next} className={buttonClass({ variant: "ink", block: true })}>
                {next === "/" ? "Go to the home page" : "Back to where you were"}
              </Link>
            </>
          ) : (
            <>
              <h2 ref={panelHeading} tabIndex={-1} className={`t-h2 ${styles.title}`}>
                {copy.title}
              </h2>
              <p className={styles.intro}>
                Free. Search and every section stay open without an account; signing in only saves course
                progress. {copy.back}
              </p>

              {failure && (
                <p className={styles.failure} role="alert">
                  <Icon name="alert" size={18} />
                  {failure}
                </p>
              )}

              {social && (
                <div className={styles.providers}>
                  {methods?.github && (
                    <Button
                      variant="ink"
                      icon="github"
                      block
                      disabled={pending !== null}
                      onClick={() => withProvider("github")}
                    >
                      {pending === "github" ? "Opening GitHub…" : "Continue with GitHub"}
                    </Button>
                  )}
                  {methods?.google && (
                    <Button
                      variant="outline"
                      icon="google"
                      block
                      disabled={pending !== null}
                      onClick={() => withProvider("google")}
                    >
                      {pending === "google" ? "Opening Google…" : "Continue with Google"}
                    </Button>
                  )}
                </div>
              )}

              {social && methods?.email && (
                <div className={styles.or}>
                  <span>or</span>
                </div>
              )}

              {methods?.email && (
                <form onSubmit={sendLink} className={styles.emailForm}>
                  <label htmlFor="sign-in-email" className={styles.label}>
                    Email
                  </label>
                  <input
                    ref={emailInput}
                    id="sign-in-email"
                    className={styles.input}
                    type="email"
                    name="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="you@example.com"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                  <Button type="submit" variant="soft" block disabled={pending !== null}>
                    {pending === "email" ? "Sending…" : "Email me a sign-in link"}
                  </Button>
                </form>
              )}

              <p className={styles.fine}>
                Videos play from YouTube, so YouTube&apos;s own terms apply to playback.{" "}
                <Link href="/privacy">What signing in keeps</Link>
              </p>
            </>
          )}
        </div>
      </section>
    </main>
  );
}

interface ExampleData {
  stream: StreamDetail;
  section: Section;
  duration: number;
}

/**
 * A real section from the catalog, read when the page opens, so moderation
 * decides what shows: the newest stream with sections, and its pick or else
 * the section with the most topics (a break or a stream's setup has few),
 * longest first. Null when there is none to show.
 */
/** How many recent streams the first look covers; past them it reads on, as the home page does. */
const EXAMPLE_PAGE = 6;

async function loadExample(): Promise<ExampleData | null> {
  const newest = await newestWithSections(await api.streams({ limit: EXAMPLE_PAGE }), EXAMPLE_PAGE);
  const stream = newest && (await api.stream(newest.id));
  if (!stream || stream.sections.length === 0) return null;
  const duration = stream.durationSeconds ?? Math.max(...stream.sections.map((s) => s.endSeconds ?? s.startSeconds));
  const richest = [...stream.sections].sort(
    (a, b) => b.topics.length - a.topics.length || (sectionLength(b) ?? 0) - (sectionLength(a) ?? 0),
  )[0]!;
  return { stream, section: stream.sections.find((s) => s.isPick) ?? richest, duration };
}

/** Where the example is not read yet, or there is none: the same picture, without a real section. */
const GENERIC_CUTS = [0, 9, 15, 24, 31, 38, 47, 55, 61, 70, 78, 86, 100];
const GENERIC: RibbonSegment[] = GENERIC_CUTS.slice(0, -1).map((start, i) => ({
  id: String(i),
  start,
  end: GENERIC_CUTS[i + 1]!,
  title: "",
  state: i === 6 ? "now" : "unwatched",
}));

/** A result as the product shows it: a section's span on its stream's ribbon. */
function Example() {
  const state = useLoad(loadExample, []);
  const example = state.status === "ready" ? state.data : null;
  const segments: RibbonSegment[] = example
    ? example.stream.sections.map((s) => ({
        id: s.id,
        start: s.startSeconds,
        end: s.endSeconds ?? example.duration,
        title: s.title,
        state: s.id === example.section.id ? "now" : "unwatched",
      }))
    : GENERIC;
  return (
    <figure className={styles.example}>
      <div className={styles.exampleHead}>
        <VideoThumb youtubeId={example?.stream.externalId} size="md" className={styles.exampleThumb} />
        <figcaption>
          {example ? (
            <>
              <p className={`t-mono ${styles.exampleTitle}`}>{streamName(example.stream)}</p>
              <p className={`t-mono ${styles.exampleMeta}`}>
                {formatTimecode(example.duration)} · {plural(example.stream.sections.length, "section")}
              </p>
            </>
          ) : (
            <>
              <Skeleton width="80%" />
              <Skeleton width="50%" />
            </>
          )}
        </figcaption>
      </div>
      {/* A picture of the stream: the section it marks is named in the text below. */}
      <div aria-hidden="true">
        <SegmentRibbon duration={example?.duration ?? 100} segments={segments} />
      </div>
      {example ? (
        <p className={styles.exampleSection}>
          <span className={`t-mono ${styles.examplePill}`}>{formatTimecode(example.section.startSeconds)}</span>
          {example.section.title}
        </p>
      ) : (
        <p className={styles.exampleSection}>
          <Skeleton width="70%" height={16} />
        </p>
      )}
    </figure>
  );
}
