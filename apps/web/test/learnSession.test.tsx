import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Learn } from "@/components/Learn";
import type { ViewerState } from "@/lib/viewer";

const session = vi.hoisted(() => ({ current: { status: "loading" } as ViewerState }));
vi.mock("@/lib/viewer", () => ({ useViewer: () => session.current }));

afterEach(() => {
  session.current = { status: "loading" };
});

function open() {
  window.history.replaceState(null, "", "/learn?course=postgres-in-production&lesson=lesson-6");
  return render(<Learn />);
}

describe("Learn, a course lesson", () => {
  it("asks a signed-out visitor to sign in, coming back to the lesson", async () => {
    session.current = { status: "signed-out" };
    open();
    const signIn = await screen.findByRole("link", { name: "Sign in" });
    expect(signIn.getAttribute("href")).toBe(
      "/sign-in?next=%2Flearn%3Fcourse%3Dpostgres-in-production%26lesson%3Dlesson-6&intent=start-course",
    );
  });

  it("offers a retry when sign-in cannot be asked", async () => {
    const retry = vi.fn();
    session.current = { status: "unknown", retry };
    open();
    (await screen.findByRole("button", { name: "Try again" })).click();
    expect(retry).toHaveBeenCalled();
  });
});
