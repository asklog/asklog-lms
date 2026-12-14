import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AccountMenu } from "@/components/auth/AccountMenu";
import type { Session, SessionUser } from "@/lib/auth";

let session: Session;
const signOut = vi.fn<() => Promise<boolean>>();

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  useSession: () => session,
  signOut: () => signOut(),
}));

const learner = { id: "u1", email: "learner@example.com", name: "Learner" } as SessionUser;

describe("AccountMenu", () => {
  it("signs in back to the same page, query and all", () => {
    window.history.replaceState(null, "", "/topic?slug=postgres");
    session = { status: "signed-out" };
    render(<AccountMenu />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      "/sign-in?next=%2Ftopic%3Fslug%3Dpostgres",
    );
  });

  it("links a signed-in learner to what their account keeps", async () => {
    session = { status: "signed-in", user: learner };
    render(<AccountMenu />);
    await userEvent.click(screen.getByRole("button", { name: "Account: Learner" }));
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
  });

  it("keeps the menu open and says so when signing out fails", async () => {
    session = { status: "signed-in", user: learner };
    signOut.mockResolvedValueOnce(false);
    render(<AccountMenu />);
    await userEvent.click(screen.getByRole("button", { name: "Account: Learner" }));
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not sign out/);
    expect(screen.getByRole("button", { name: "Try signing out again" })).toBeTruthy();

    signOut.mockResolvedValueOnce(true);
    await userEvent.click(screen.getByRole("button", { name: "Try signing out again" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(signOut).toHaveBeenCalledTimes(2);
  });
});
