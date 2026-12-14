import type { Metadata } from "next";
import { pageMetadata } from "@/lib/pageMetadata";
import styles from "./Privacy.module.css";

export const metadata: Metadata = pageMetadata({
  title: "Privacy",
  description: "What asklog learn keeps when you sign in, why, and how to have it removed.",
  path: "/privacy",
});

/** Plain words on what learn keeps. Kept in step with the api's schema (apps/api/src/db/schema.ts). */
export default function Page() {
  return (
    <main className={`container ${styles.page}`}>
      <h1 className="t-h1">Privacy</h1>
      <p className={`${styles.lede} c-2`}>
        Search, topics and every section are open without an account. Signing in only saves your course progress,
        and this page lists everything that keeps.
      </p>

      <div className={styles.body}>
        <h2 className="t-h3">When you sign in</h2>
        <p>You sign in with GitHub, Google or a link sent to your email. From that we keep:</p>
        <ul>
          <li>your name, email address and profile picture link, as GitHub or Google share them;</li>
          <li>the ID GitHub or Google uses for you, so the same account opens next time;</li>
          <li>
            the access tokens they hand back, encrypted. We never use them to call GitHub or Google for you, and
            we keep no ID token.
          </li>
        </ul>
        <p>
          We ask GitHub and Google only for your basic profile and email address, never for your repositories,
          contacts or files. An account is only made for an email address the provider has verified.
        </p>

        <h2 className="t-h3">While you are signed in</h2>
        <p>
          A session cookie on learn-api.asklog.ai keeps you signed in for up to 30 days. With each session we keep
          the IP address and browser it was started from, so a session can be recognized. Sign-in attempts are
          counted per IP address to stop abuse.
        </p>

        <h2 className="t-h3">Your progress</h2>
        <p>
          The courses you start, the last lesson you opened, and for each section or video how far you watched
          and whether you finished it.
        </p>

        <h2 className="t-h3">In your browser only</h2>
        <p>
          Your light or dark theme and whether keyboard shortcuts are on are kept in your browser&apos;s local
          storage and never sent to us.
        </p>

        <h2 className="t-h3">Who else is involved</h2>
        <ul>
          <li>GitHub or Google, when you sign in with them, under their own privacy policies.</li>
          <li>Resend, which delivers sign-in emails, when you ask for one.</li>
          <li>
            YouTube, which plays every video. Players load from youtube-nocookie.com and only start when you press
            play; YouTube&apos;s own terms apply to playback.
          </li>
        </ul>
        <p>There are no ads and no analytics or tracking scripts, and nothing is sold or shared for marketing.</p>

        <h2 className="t-h3">Removing it</h2>
        <p>
          Signing out ends the session. To have your account and progress deleted, write to{" "}
          <a href="mailto:asklogai@gmail.com">asklogai@gmail.com</a> from the address you signed in with; deleting
          the account removes its sessions, sign-in links and progress with it.
        </p>
      </div>
    </main>
  );
}
