import { vi } from "vitest";

/** The player states the embed listens for, as YouTube numbers them. */
export const STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2 } as const;

interface Options {
  videoId: string;
  playerVars: { start?: number };
  events: {
    onReady?: (event: { target: FakePlayer }) => void;
    onStateChange?: (event: { data: number; target: FakePlayer }) => void;
    onError?: (event: { data: number; target: FakePlayer }) => void;
  };
}

/** Stands in for YT.Player: the test sets the time and plays the events. */
export class FakePlayer {
  static made: FakePlayer[] = [];
  time: number;
  readonly seekTo = vi.fn((seconds: number) => {
    this.time = seconds;
  });
  readonly pauseVideo = vi.fn();
  readonly playVideo = vi.fn();
  readonly destroy = vi.fn();

  constructor(
    _target: HTMLElement,
    readonly options: Options,
  ) {
    this.time = options.playerVars.start ?? 0;
    FakePlayer.made.push(this);
  }

  getCurrentTime() {
    return this.time;
  }

  getIframe() {
    return document.createElement("iframe");
  }

  /** Plays the state change through the embed's listener, at `time` if given. */
  emit(state: number, time?: number) {
    if (time !== undefined) this.time = time;
    this.options.events.onStateChange?.({ data: state, target: this });
  }

  fail() {
    this.options.events.onError?.({ data: 150, target: this });
  }

  static last(): FakePlayer {
    const player = FakePlayer.made.at(-1);
    if (!player) throw new Error("no YouTube player was made");
    return player;
  }
}

export const fakeYT = {
  Player: FakePlayer,
  PlayerState: STATE,
} as unknown as typeof YT;
