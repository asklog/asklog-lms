import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignIn } from "@/app/sign-in/SignIn";
import { api } from "@/lib/api";

const magicLink = vi.fn();
const social = vi.fn();
const methods = vi.fn();

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    useSession: () => ({ status: "signed-out" }),
    signInMethods: () => methods(),
    authClient: { signIn: { magicLink: (...args: unknown[]) => magicLink(...args), social: (...args: unknown[]) => social(...args) } },
  };
});

beforeEach(() => {
  window.history.replaceState(null, "", "/sign-in?next=%2Fcourses%2Fpostgres");
  magicLink.mockReset();
  social.mockReset();
  methods.mockReset().mockResolvedValue(known({ github: true, google: true, email: true }));
});

function known(on: { github: boolean; google: boolean; email: boolean }) {
  return { status: "known", methods: on };
}

async function sendTo(address: string) {
  await userEvent.type(await screen.findByLabelText("Email"), address);
  await userEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
}

describe("SignIn", () => {
  it("recovers when the email request never gets an answer", async () => {
    magicLink.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<SignIn />);
    await sendTo("learner@example.com");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not reach asklog learn/);
    expect(screen.getByRole("button", { name: "Email me a sign-in link" }).hasAttribute("disabled")).toBe(false);
  });

  it("recovers when the provider request never gets an answer", async () => {
    social.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<SignIn />);
    await userEvent.click(await screen.findByRole("button", { name: "Continue with GitHub" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not reach asklog learn/);
    expect(screen.getByRole("button", { name: "Continue with GitHub" }).hasAttribute("disabled")).toBe(false);
  });

  it("moves focus to the confirmation, and back to the field", async () => {
    magicLink.mockResolvedValueOnce({ data: { status: true }, error: null });
    render(<SignIn />);
    await screen.findByLabelText("Email");
    expect(document.activeElement).toBe(document.body);
    await sendTo("learner@example.com");
    const heading = await screen.findByRole("heading", { name: "Check your email" });
    expect(document.activeElement).toBe(heading);

    await userEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Email"));
  });

  it("ignores a resend that finishes after the learner chose a different email", async () => {
    magicLink.mockResolvedValueOnce({ data: { status: true }, error: null });
    let finishResend: (value: unknown) => void = () => undefined;
    magicLink.mockReturnValueOnce(new Promise((resolve) => (finishResend = resolve)));
    render(<SignIn />);
    await sendTo("old@example.com");
    await screen.findByRole("heading", { name: "Check your email" });

    await userEvent.click(screen.getByRole("button", { name: "Send it again" }));
    await userEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    const field = screen.getByLabelText("Email");
    expect(document.activeElement).toBe(field);

    finishResend({ data: { status: true }, error: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("heading", { name: "Check your email" })).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(screen.getByRole("button", { name: "Email me a sign-in link" }).hasAttribute("disabled")).toBe(false);
  });

  describe("its example", () => {
    afterEach(() => vi.restoreAllMocks());
    const video = { id: "v1", externalId: "yt1", kind: "live" as const, title: "Live build | Opus 5.5", publishedAt: "2026-11-13T18:00:00Z", durationSeconds: 3000 };
    const section = (id: string, start: number, end: number, title: string, isPick = false) => ({
      id, video, startSeconds: start, endSeconds: end, title, level: null, topics: [], isPick,
    });

    it("shows a real section the catalog serves now, its pick, at its own start", async () => {
      vi.spyOn(api, "streams").mockResolvedValue([{ ...video, sectionCount: 2 }]);
      vi.spyOn(api, "stream").mockResolvedValue({
        ...video,
        sectionCount: 2,
        chapters: [],
        sections: [section("a", 0, 2000, "A long warm-up"), section("b", 2000, 2400, "Is pg_notify scalable?", true)],
      });
      methods.mockResolvedValue(known({ github: true, google: true, email: true }));
      render(<SignIn />);
      const figure = screen.getByRole("figure");
      expect(await within(figure).findByText("Is pg_notify scalable?")).toBeTruthy();
      expect(figure.textContent).toContain("33:20");
      // Named the way the home page names a stream, not by the channel's alike titles.
      expect(within(figure).getByText("Stream, 13 Nov · Opus 5.5")).toBeTruthy();
      expect(figure.textContent).not.toContain("Live build");
      // The ribbon is a picture: the section is named in the text, so its parts are hidden from screen readers.
      expect(within(figure).queryAllByRole("img")).toHaveLength(0);
    });

    it("without a pick, shows the section with the most topics", async () => {
      const tagged = { ...section("b", 2000, 2400, "Moving the deploy to Argo CD"), topics: [{ slug: "devops", name: "DevOps" }, { slug: "ci-cd", name: "CI CD" }] };
      vi.spyOn(api, "streams").mockResolvedValue([{ ...video, sectionCount: 2 }]);
      vi.spyOn(api, "stream").mockResolvedValue({
        ...video,
        sectionCount: 2,
        chapters: [],
        sections: [section("a", 0, 2000, "Wi-Fi drop and coffee break"), tagged],
      });
      methods.mockResolvedValue(known({ github: true, google: true, email: true }));
      render(<SignIn />);
      expect(await within(screen.getByRole("figure")).findByText("Moving the deploy to Argo CD")).toBeTruthy();
    });

    it("looks past recent streams that have no public sections yet", async () => {
      const empty = Array.from({ length: 6 }, (_, i) => ({ ...video, id: `new-${i}`, sectionCount: 0 }));
      const streams = vi
        .spyOn(api, "streams")
        .mockImplementation(async ({ offset = 0 }) => (offset === 0 ? empty : [{ ...video, sectionCount: 1 }]));
      vi.spyOn(api, "stream").mockResolvedValue({
        ...video,
        sectionCount: 1,
        chapters: [],
        sections: [section("b", 2000, 2400, "Is pg_notify scalable?", true)],
      });
      methods.mockResolvedValue(known({ github: true, google: true, email: true }));
      render(<SignIn />);
      expect(await within(screen.getByRole("figure")).findByText("Is pg_notify scalable?")).toBeTruthy();
      expect(streams).toHaveBeenCalledWith(expect.objectContaining({ offset: 6 }));
      expect(api.stream).toHaveBeenCalledWith("v1");
    });

    it("shows a picture with no section when the catalog has none to show", async () => {
      vi.spyOn(api, "streams").mockResolvedValue([{ ...video, sectionCount: 1 }]);
      // Hidden by moderation since it was listed.
      vi.spyOn(api, "stream").mockResolvedValue(null);
      methods.mockResolvedValue(known({ github: true, google: true, email: true }));
      render(<SignIn />);
      await screen.findByLabelText("Email");
      await waitFor(() => expect(api.stream).toHaveBeenCalled());
      // No section and no time: only the bare picture.
      expect(screen.getByRole("figure").textContent).not.toMatch(/\d/);
    });
  });

  it("offers only the ways of signing in the api has on", async () => {
    methods.mockResolvedValue(known({ github: false, google: false, email: true }));
    render(<SignIn />);
    await screen.findByLabelText("Email");
    expect(screen.queryByRole("button", { name: "Continue with GitHub" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    expect(screen.queryByText("or")).toBeNull();
  });

  it("says sign-in is not open when the api has every way off", async () => {
    methods.mockResolvedValue(known({ github: false, google: false, email: false }));
    render(<SignIn />);
    await screen.findByRole("heading", { name: "Sign-in is not open yet" });
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with GitHub" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to where you were" }).getAttribute("href")).toBe("/courses/postgres");
  });

  it("offers every way when the api answers without saying which are on", async () => {
    methods.mockResolvedValue({ status: "unknown" });
    render(<SignIn />);
    await screen.findByRole("button", { name: "Continue with GitHub" });
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });

  it("says sign-in cannot be reached, and tries again", async () => {
    methods.mockResolvedValueOnce({ status: "unreachable" });
    render(<SignIn />);
    await screen.findByRole("heading", { name: "Can't reach sign-in right now" });
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with GitHub" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Continue with GitHub" });
    expect(methods).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Sign in to asklog learn" }));
    expect(screen.queryByRole("heading", { name: "Can't reach sign-in right now" })).toBeNull();
  });

  it("keeps focus on the panel when trying again fails again", async () => {
    methods.mockResolvedValue({ status: "unreachable" });
    render(<SignIn />);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Try again" });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Can't reach sign-in right now" }));
  });
});
