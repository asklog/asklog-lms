import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  YouTubeEmbed,
  type YouTubeEmbedHandle,
} from "@/components/player/YouTubeEmbed";
import { loadYouTube } from "@/lib/youtube";
import { FakePlayer, STATE, fakeYT } from "./helpers/youtube";

vi.mock("@/lib/youtube", () => ({ loadYouTube: vi.fn() }));
const load = vi.mocked(loadYouTube);

beforeEach(() => {
  FakePlayer.made = [];
  load.mockReset();
  load.mockResolvedValue(fakeYT);
});

async function embed(props: Partial<Parameters<typeof YouTubeEmbed>[0]> = {}) {
  const ref = createRef<YouTubeEmbedHandle>();
  const onTime = vi.fn();
  const onEnded = vi.fn();
  render(
    <YouTubeEmbed
      ref={ref}
      youtubeId="yt1"
      title="A section"
      start={120}
      from={100}
      to={200}
      onTime={onTime}
      onEnded={onEnded}
      {...props}
    />,
  );
  await act(async () => undefined);
  return {
    ref,
    onTime,
    onEnded,
    get player() {
      return FakePlayer.last();
    },
  };
}

describe("YouTubeEmbed", () => {
  it("keeps playback inside the section until it is released", async () => {
    const { ref, player, onEnded } = await embed();
    // A seek on YouTube's own timeline before the section goes back to its start.
    act(() => player.emit(STATE.PAUSED, 40));
    expect(player.seekTo).toHaveBeenLastCalledWith(100, true);

    // At the end it stops, once.
    act(() => player.emit(STATE.PAUSED, 200));
    act(() => player.emit(STATE.PAUSED, 201));
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(onEnded).toHaveBeenCalledTimes(1);

    // Keep watching: the same player plays on past the end.
    act(() => ref.current!.release());
    act(() => player.emit(STATE.PAUSED, 260));
    expect(FakePlayer.made).toHaveLength(1);
    expect(player.destroy).not.toHaveBeenCalled();
    expect(player.playVideo).toHaveBeenCalled();
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it("starts where it was asked, while the section's start stays the bound", async () => {
    const { player } = await embed({ start: 150 });
    expect(player.options.playerVars.start).toBe(150);
  });

  it("offers a retry and YouTube when the player cannot load", async () => {
    load.mockRejectedValueOnce(new Error("blocked"));
    await embed();
    expect(screen.getByRole("alert").textContent).toContain(
      "The video could not play here.",
    );
    expect(
      screen
        .getByRole("link", { name: /Watch on YouTube/ })
        .getAttribute("href"),
    ).toContain("yt1");

    await act(async () =>
      screen.getByRole("button", { name: "Try again" }).click(),
    );
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers the same when YouTube cannot play the video", async () => {
    const { player } = await embed();
    act(() => player.fail());
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
