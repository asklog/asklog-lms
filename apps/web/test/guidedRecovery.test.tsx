import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { Editor } from "@/components/guided/Editor";
import { adminCall, AdminError } from "@/lib/admin";

vi.mock("@/lib/admin", async (original) => ({
  ...(await original<typeof import("@/lib/admin")>()),
  adminCall: vi.fn(),
}));

const call = vi.mocked(adminCall);
const course = {
  slug: "practice", revision: 5, publishedVersion: 3,
  draft: { title: "Practice", description: "Server goal", modules: [] },
};
const open = (initial = course, reload = vi.fn()) =>
  render(<Editor adminId="author" initial={initial} reload={reload} />);
const edit = (value: string) => fireEvent.change(screen.getByLabelText("Course goal"), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name });
const warns = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => {
  call.mockReset();
});

it.each([true, false])("recovers edits on their original revision after a server change (attempted save: %s)", async (attempt) => {
  const first = open();
  edit("Local goal");
  if (attempt) {
    call.mockRejectedValueOnce(new AdminError("CONFLICT", "Reload the newer draft before editing."));
    await userEvent.click(button("Save draft"));
    await screen.findByRole("alert");
  }
  first.unmount();
  const newer = { ...course, revision: 6, publishedVersion: 6, draft: { ...course.draft, description: "New server goal" } };
  const reload = vi.fn();
  const restored = open(newer, reload);
  expect(screen.getByDisplayValue("Local goal")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("Draft 5");
  expect(screen.getByRole("status").textContent).toContain("Live v6");
  expect(screen.getByRole("alert").textContent).toContain(attempt ? "Reload the newer draft" : "A newer draft is available");
  edit("Keep these notes");
  expect(button("Save draft").hasAttribute("disabled")).toBe(true);
  expect(button("Publish").hasAttribute("disabled")).toBe(true);
  expect(call).toHaveBeenCalledTimes(attempt ? 1 : 0);
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await userEvent.click(button("Reload draft"));
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("Keep these notes")).toBeTruthy();
  await userEvent.click(button("Reload draft"));
  expect(reload).toHaveBeenCalledOnce();
  confirm.mockRestore();
  restored.unmount();
  open(newer);
  expect(screen.getByDisplayValue("New server goal")).toBeTruthy();
  expect(warns()).toBe(false);
});

it("warns after navigation until the last pending draft has been saved or discarded", async () => {
  expect(warns()).toBe(false);
  const first = open();
  edit("First goal");
  first.unmount();
  expect(warns()).toBe(true);
  const other = { ...course, slug: "second" };
  const second = open(other);
  edit("Second goal");
  second.unmount();
  const restored = open();
  call.mockResolvedValueOnce({ ...course, revision: 6 });
  await userEvent.click(button("Save draft"));
  expect(call).toHaveBeenCalledWith("guided-save", expect.objectContaining({ revision: 5 }));
  restored.unmount();
  expect(warns()).toBe(true);
  open(other);
  expect(screen.getByDisplayValue("Second goal")).toBeTruthy();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  await userEvent.click(button("Discard changes"));
  confirm.mockRestore();
  expect(warns()).toBe(false);
});
