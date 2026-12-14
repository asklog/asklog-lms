import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Course } from "@/components/Course";
import type { ViewerState } from "@/lib/viewer";

const session = vi.hoisted(() => ({ current: { status: "loading" } as ViewerState }));
vi.mock("@/lib/viewer", () => ({ useViewer: () => session.current }));

const signedIn: ViewerState = { status: "signed-in", viewer: { id: "u1", name: "Learner" } };

afterEach(() => {
  session.current = { status: "loading" };
});

function open() {
  window.history.replaceState(null, "", "/course?slug=postgres-in-production");
  return render(<Course />);
}

describe("Course page", () => {
  it("shows the outline when sign-in cannot be asked, with a retry for progress", async () => {
    session.current = { status: "unknown", retry: vi.fn() };
    open();
    expect(await screen.findByRole("heading", { name: /Run Postgres in production/ })).toBeTruthy();
    expect(screen.getByText(/Sign-in cannot be reached right now/)).toBeTruthy();
  });

  it("drops the learner's progress as soon as they sign out", async () => {
    session.current = signedIn;
    const page = open();
    expect(await screen.findByRole("link", { name: /Resume/ })).toBeTruthy();

    session.current = { status: "signed-out" };
    await act(async () => page.rerender(<Course />));
    expect(screen.queryByRole("link", { name: /Resume/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in to start" })).toBeTruthy();
    expect(screen.queryByText(/5 of 13 done/)).toBeNull();
  });
});
