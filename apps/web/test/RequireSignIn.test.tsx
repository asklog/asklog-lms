import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequireSignIn } from "@/components/auth/RequireSignIn";
import type { Session, SessionUser } from "@/lib/auth";
import { router } from "./helpers/navigation";

let session: Session;

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  useSession: () => session,
}));

beforeEach(() => {
  window.history.replaceState(null, "", "/courses/postgres?lesson=3");
});

const page = (signedIn: SessionUser) => <p>Hello {signedIn.email}</p>;

describe("RequireSignIn", () => {
  it("waits while the session loads", () => {
    session = { status: "loading" };
    render(<RequireSignIn fallback={<p>Loading</p>}>{page}</RequireSignIn>);
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("sends a signed-out learner to sign in, returning to the same page", () => {
    session = { status: "signed-out" };
    render(<RequireSignIn intent="start-course">{page}</RequireSignIn>);
    expect(screen.queryByText(/Hello/)).toBeNull();
    expect(router.replace).toHaveBeenCalledWith(
      "/sign-in?next=%2Fcourses%2Fpostgres%3Flesson%3D3&intent=start-course",
    );
  });

  it("offers a retry, and stays, when the session cannot be checked", async () => {
    const retry = vi.fn();
    session = { status: "unknown", retry };
    render(<RequireSignIn>{page}</RequireSignIn>);
    expect(screen.getByRole("alert").textContent).toMatch(/Could not check that you are signed in/);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("shows the page to a signed-in learner", () => {
    session = { status: "signed-in", user: { id: "u1", email: "learner@example.com", name: "" } as SessionUser };
    render(<RequireSignIn>{page}</RequireSignIn>);
    expect(screen.getByText("Hello learner@example.com")).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
