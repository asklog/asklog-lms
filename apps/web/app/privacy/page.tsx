import { SIGN_IN_LINK_MINUTES } from "@asklog-lms/contracts";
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
        Search, topics and every section are open without an account. Sign in to save your course progress; this
        page lists everything an account keeps.
      </p>

      <div className={styles.body}>
        <h2 className="t-h3">When you sign in</h2>
        <p>You sign in with GitHub, Google or a link sent to your email. From that we keep:</p>
        <ul>
          <li>
            your email address, and with GitHub or Google also your name and profile picture link, as they share
            them;
          </li>
          <li>the ID GitHub or Google uses for you, so the same account opens next time;</li>
          <li>
            the access and refresh tokens they hand back, encrypted, with their scopes and expiry times. They are
            kept because the sign-in library stores them; asklog learn has no feature that acts on your GitHub or
            Google account. No ID token is kept.
          </li>
        </ul>
        <p>
          We ask GitHub and Google only for your basic profile and email address, never for your repositories,
          contacts or files. An account is only made for an email address the provider has verified.
        </p>
        <p>
          A sign-in link sent by email works once and expires after {SIGN_IN_LINK_MINUTES} minutes. Your account keeps
          your email address either way. Sending the link also makes a separate, temporary record of the address and
          a hashed copy of the link, which is cleared when the link is used or, once expired, cleaned up.
          The page to return you to travels in the link itself, and while you sign in with GitHub or Google it is
          held briefly with the sign-in attempt.
        </p>

        <h2 className="t-h3">While you are signed in</h2>
        <p>
          A session cookie on learn-api.asklog.ai keeps you signed in. It lasts 30 days and is renewed at most once a
          day while you keep using the site, so it ends about 30 days after your last visit, or when you sign out.
          With each session we keep the IP address and browser it was started from.
        </p>
        <p>
          To stop abuse, requests are counted per IP address for a short time, and sign-in emails also per email
          address, kept as a one-way hash for that count.
        </p>

        <h2 className="t-h3">Your progress</h2>
        <p>
          The courses you start, and for each lesson you play in a course: where to resume and whether you finished
          it. For each course, the last lesson you made progress in. Sections played from search or a topic are not
          recorded.
        </p>

        <h2 className="t-h3">In your browser only</h2>
        <p>
          Your light or dark theme and whether keyboard shortcuts are on are kept in your browser&apos;s local
          storage. When you sign out, a short note is left there too, so other open tabs sign out as well. None of
          this is sent to us.
        </p>

        <h2 className="t-h3">Who else is involved</h2>
        <ul>
          <li>GitHub or Google, when you sign in with them, under their own privacy policies.</li>
          <li>Resend, which delivers sign-in emails, when you ask for one: it sees your address and the link.</li>
          <li>
            YouTube, which hosts every video. Thumbnails load from YouTube as you browse, and opening a lesson loads
            YouTube&apos;s player script from youtube.com and the video from youtube-nocookie.com, before you press
            play. YouTube&apos;s own privacy policy applies to that, including any ads it shows in its player.
          </li>
        </ul>
        <p>
          asklog learn adds no ads and no analytics or tracking scripts of its own, and nothing is sold or shared
          for marketing.
        </p>

        <h2 className="t-h3">Removing it</h2>
        <p>
          Signing out ends the session. To have your account and progress deleted, write to{" "}
          <a href="mailto:asklogai@gmail.com">asklogai@gmail.com</a> from the address you signed in with. Deleting
          the account removes its sessions, its links to your GitHub or Google accounts (with the stored tokens) and
          its progress. Your accounts at GitHub and Google are not affected.
        </p>
      </div>
    </main>
  );
}
