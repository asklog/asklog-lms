"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { youtubeUrl } from "@asklog-lms/design";
import { loadYouTube } from "@/lib/youtube";
import styles from "./YouTubeEmbed.module.css";

export interface YouTubeEmbedHandle {
  /** Plays from `seconds` into the video, kept inside the section while it is held. */
  seekTo(seconds: number): void;
  /** Lets playback go on past the section's end, in the same player. */
  release(): void;
}

interface Props {
  /** The YouTube video id. */
  youtubeId: string;
  title: string;
  /** Where playback first starts, in seconds: the section's start, a saved place or a shared moment. */
  start: number;
  /** The section's start: playback is kept at or after it until released. */
  from?: number;
  /** The section's end: playback stops there until released. Undefined plays to the video's end. */
  to?: number;
  /** Heard about four times a second while playing, with the time in the video. */
  onTime?: (seconds: number) => void;
  /** Heard when playback reaches `to`, or the end of the video. */
  onEnded?: () => void;
}

/** How often the time is read while playing, in milliseconds. */
const TICK = 250;

/**
 * The YouTube embed, held to a section's start and end. It plays from
 * youtube-nocookie.com and never autoplays: the learner presses play. The
 * player is made once per video; holding and releasing the section never
 * rebuilds it. If YouTube cannot load or play the video, it offers a retry
 * and the video on YouTube.
 */
export const YouTubeEmbed = forwardRef<YouTubeEmbedHandle, Props>(function YouTubeEmbed(
  { youtubeId, title, start, from = 0, to, onTime, onEnded },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YT.Player | undefined>(undefined);
  const held = useRef(true);
  const ended = useRef(false);
  const latest = useRef({ title, start, from, to, onTime, onEnded });
  latest.current = { title, start, from, to, onTime, onEnded };
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const check = () => {
      const p = player.current;
      if (!p) return;
      const now = p.getCurrentTime();
      const { from, to } = latest.current;
      if (held.current) {
        // A seek on YouTube's own timeline stays inside the section until it is released.
        if (now < from - 1) {
          p.seekTo(from, true);
          return;
        }
        if (to !== undefined && now >= to) {
          p.pauseVideo();
          if (!ended.current) {
            ended.current = true;
            latest.current.onTime?.(to);
            latest.current.onEnded?.();
          }
          return;
        }
      }
      if (to === undefined || now < to) ended.current = false;
      latest.current.onTime?.(now);
    };

    loadYouTube().then(
      (yt) => {
        if (cancelled || !host.current) return;
        const target = document.createElement("div");
        host.current.replaceChildren(target);
        player.current = new yt.Player(target, {
          host: "https://www.youtube-nocookie.com",
          videoId: youtubeId,
          playerVars: { start: Math.floor(latest.current.start), playsinline: 1, rel: 0 },
          events: {
            onReady: (event) => event.target.getIframe().setAttribute("title", latest.current.title),
            onStateChange: (event) => {
              window.clearInterval(timer);
              if (event.data === yt.PlayerState.PLAYING) {
                check();
                timer = window.setInterval(check, TICK);
              }
              if (event.data === yt.PlayerState.PAUSED) check();
              if (event.data === yt.PlayerState.ENDED && !ended.current) {
                ended.current = true;
                latest.current.onEnded?.();
              }
            },
            onError: () => !cancelled && setFailed(true),
          },
        });
      },
      () => !cancelled && setFailed(true),
    );

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      player.current?.destroy();
      player.current = undefined;
    };
    // One player per video (and per retry); the range and start are read when needed.
  }, [youtubeId, attempt]);

  useImperativeHandle(ref, () => ({
    seekTo(seconds) {
      const p = player.current;
      if (!p) return;
      const { from, to } = latest.current;
      if (held.current && to !== undefined && seconds >= to) return;
      ended.current = false;
      p.seekTo(held.current ? Math.max(seconds, from) : seconds, true);
      p.playVideo();
    },
    release() {
      held.current = false;
      ended.current = false;
      player.current?.playVideo();
    },
  }));

  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };

  return (
    <div className={styles.embed}>
      <div ref={host} className={styles.frame} />
      {failed && (
        <div className={styles.failed} role="alert">
          <p className={styles.failedTitle}>The video could not play here.</p>
          <p>YouTube did not load it. Try again, or watch it on YouTube.</p>
          <div className={styles.failedActions}>
            <button type="button" className={styles.failedButton} onClick={retry}>
              Try again
            </button>
            <a
              className={styles.failedButton}
              href={youtubeUrl(youtubeId, player.current?.getCurrentTime?.() ?? start)}
              target="_blank"
              rel="noreferrer"
            >
              Watch on YouTube<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
        </div>
      )}
    </div>
  );
});
