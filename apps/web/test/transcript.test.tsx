import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Transcript } from "@/components/player/Transcript";

describe("Transcript", () => {
  it("plays from a timed line", () => {
    const onPlay = vi.fn();
    const lines = [
      { startSeconds: 100, text: "first" },
      { startSeconds: 160, text: "second" },
    ];
    render(<Transcript transcript={{ kind: "lines", lines }} time={170} onPlay={onPlay} />);
    screen.getByRole("button", { name: /first/ }).click();
    expect(onPlay).toHaveBeenCalledWith(100);
    expect(screen.getByRole("button", { name: /second/ }).getAttribute("aria-current")).toBe("true");
  });

  it("reads plain text when there are no times, and says when there is none", () => {
    const { unmount } = render(<Transcript transcript={{ kind: "text", text: "we add a pool" }} time={0} onPlay={vi.fn()} />);
    expect(screen.getByText("we add a pool")).toBeTruthy();
    expect(screen.getByText("No timestamps yet")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();

    render(<Transcript transcript={{ kind: "none" }} time={0} onPlay={vi.fn()} />);
    expect(screen.getByText("No transcript for this section yet.")).toBeTruthy();
  });
});
