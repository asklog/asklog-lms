import type { GuidedStep } from "@asklog-lms/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { Editor } from "@/components/guided/Editor";
import { GuidedCourses } from "@/components/guided/GuidedCourses";
import type { Course } from "@/components/guided/Version";
import { AdminError, adminCall } from "@/lib/admin";
import { router } from "./helpers/navigation";

vi.mock("@/lib/admin", async (original) => ({
  ...(await original<typeof import("@/lib/admin")>()),
  adminCall: vi.fn(),
}));

const call = vi.mocked(adminCall);
const task: GuidedStep = {
  id: crypto.randomUUID(), title: "Prepare", body: "Start here.", required: true,
  gate: "sequence", kind: "task", rule: { method: "manual" },
};
const quiz: GuidedStep = {
  id: crypto.randomUUID(), title: "Check knowledge", required: true, gate: task.id, kind: "quiz",
  rule: { method: "quiz", passCount: 1, questions: [{ prompt: "Pick one", choices: ["Yes", "No"], answer: 0, hint: "Try yes" }] },
};
const course: Course = {
  slug: "practice", revision: 5, publishedVersion: 3,
  draft: { title: "Practice", description: "", modules: [{ title: "Setup", steps: [task, quiz] }] },
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));
const text = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  call.mockReset();
  window.history.replaceState(null, "", "/admin/courses?type=guided");
});

it("creates a blank draft from the directory and opens its own slug", async () => {
  call.mockResolvedValueOnce({ courses: [] }).mockResolvedValueOnce({ slug: "new-course" });
  render(<GuidedCourses />);
  await screen.findByText(/Your drafts/);
  text("Course title", "New Course");
  await click("Create draft");
  expect(call).toHaveBeenCalledWith("guided-create", { slug: "new-course", title: "New Course" });
  expect(router.push).toHaveBeenCalledWith("/admin/courses?type=guided&slug=new-course");
});

it("builds a module with a reading and checklist, then publishes the saved revision", async () => {
  const blank = { ...course, draft: { ...course.draft, modules: [] } };
  call.mockImplementation(async (fn, values) => ({ ...blank, revision: 6, ...(
    fn === "guided-save" ? { draft: (values as Course).draft } : { publishedVersion: 6 }
  ) }));
  render(<Editor adminId={crypto.randomUUID()} initial={blank} reload={vi.fn()} />);
  await click("+ Add module");
  text("Module title", "Plan");
  await userEvent.selectOptions(screen.getByLabelText("Add step to Plan"), "read");
  text("Step title", "Read this");
  text("Reading", "Keep a journal.");
  await userEvent.selectOptions(screen.getByLabelText("Add step to Plan"), "checklist");
  text("Step title", "Prepare it");
  text("Item 1", "Pick a format");
  await click("+ Add item");
  text("Item 2", "Choose a color");
  await userEvent.click(screen.getByLabelText("Require item 2"));
  expect(button("Publish").hasAttribute("disabled")).toBe(true);
  await click("Save draft");
  expect(call.mock.calls[0]).toMatchObject(["guided-save", {
    slug: "practice", revision: 5, draft: { modules: [{ title: "Plan", steps: [
      { kind: "read", body: "Keep a journal." },
      { kind: "checklist", rule: { items: [{ required: true }, { required: false }] } },
    ] }] },
  }]);
  await click("Publish");
  expect(screen.getByText(/Current learners keep/)).toBeTruthy();
  await click("Confirm publication");
  expect(call).toHaveBeenCalledWith("guided-publish", { slug: "practice", revision: 6 });
  await screen.findByText("Live v6");
});

it("requires an explicit gate repair after moving a prerequisite", async () => {
  call.mockResolvedValueOnce({ ...course, revision: 6 });
  render(<Editor adminId={crypto.randomUUID()} initial={course} reload={vi.fn()} />);
  await click(/Prepare/);
  await click(/Move down/);
  await click("Save draft");
  expect(screen.getByText(/Choose an earlier required step/)).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
  await userEvent.selectOptions(screen.getByLabelText("Unlock this step"), "open");
  await click("Save draft");
  expect(call.mock.calls[0]?.[1]).toMatchObject({ draft: { modules: [{ steps: [{ id: quiz.id, gate: "open" }, { id: task.id }] }] } });
});

it("keeps draft edits after a stale save and requires a deliberate reload", async () => {
  call.mockRejectedValue(new AdminError("CONFLICT", "Reload the newer draft before editing."));
  const reload = vi.fn();
  render(<Editor adminId={crypto.randomUUID()} initial={course} reload={reload} />);
  text("Course title", "An edit");
  await click("Save draft");
  await screen.findByText(/Reload the newer/);
  await click("Preview");
  await click("Back to editor");
  expect(screen.getByText(/Reload the newer/)).toBeTruthy();
  expect(screen.getByDisplayValue("An edit")).toBeTruthy();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await click("Reload draft");
  expect(reload).not.toHaveBeenCalled();
  await click("Reload draft");
  expect(reload).toHaveBeenCalledOnce();
  confirm.mockRestore();
});

it("withholds playback and credit until a fresh preview confirms the clip is playable", async () => {
  const sectionId = crypto.randomUUID();
  const clip: GuidedStep = { ...task, kind: "section", sectionId };
  const draft = { ...course.draft, modules: [{ title: "Setup", steps: [clip, quiz] }] };
  call.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ available: [] }).mockResolvedValueOnce({ available: [sectionId] });
  render(<Editor adminId={crypto.randomUUID()} initial={{ ...course, draft }} reload={vi.fn()} />);
  await click("Preview");
  await screen.findByText("Could not check stream sections");
  expect(screen.queryByText("Mark done")).toBeNull();
  await click("Try again");
  await screen.findByText(/This section is unavailable/);
  expect(button(/Prepare.*Unavailable/)).toBeTruthy();
  expect(screen.queryByText("Mark done")).toBeNull();
  expect(screen.queryByRole("link", { name: /Play section/ })).toBeNull();
  expect(button(/Check knowledge.*Locked/)).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
  await click("Reset preview");
  await screen.findByRole("link", { name: /Play section/ });
  await click("Mark done");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
  expect(call.mock.calls).toEqual(Array(3).fill(["section-availability", { sectionIds: [sectionId] }]));
});

it("names each question group in the editor and preview even when answer labels repeat", async () => {
  render(<Editor adminId={crypto.randomUUID()} initial={course} reload={vi.fn()} />);
  await click(/Check knowledge/);
  await click("+ Add question");
  const group = (name: string) => within(screen.getByRole("group", { name }));
  const second = group("Question 2");
  await userEvent.type(second.getByLabelText("Prompt"), "Ready?");
  await userEvent.type(second.getByLabelText("Answer 1"), "Yes");
  await userEvent.type(second.getByLabelText("Answer 2"), "No");
  await userEvent.click(second.getByLabelText("Correct answer 2"));
  expect((group("Question 1").getByLabelText("Correct answer 1") as HTMLInputElement).checked).toBe(true);
  await click("Preview");
  await click("Mark done");
  await userEvent.click(group("Pick one").getByRole("radio", { name: "Yes" }));
  await userEvent.click(group("Ready?").getByRole("radio", { name: "No" }));
  await click("Check answers");
  expect(screen.getByText("Course complete")).toBeTruthy();
});

it("previews locks and quiz retries without making a learner call", async () => {
  render(<Editor adminId={crypto.randomUUID()} initial={course} reload={vi.fn()} />);
  await click("Preview");
  await click(/Locked/);
  expect(screen.getByText("Complete “Prepare” first.")).toBeTruthy();
  expect(screen.queryByText("Pick one")).toBeNull();
  await click("View prerequisite");
  await click("Mark done");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
  await click(/Prepare.*Done/);
  await click("Resume");
  await userEvent.click(screen.getByLabelText("No"));
  await click("Check answers");
  expect(screen.getByText(/Try yes/)).toBeTruthy();
  await userEvent.click(screen.getByLabelText("Yes"));
  await click("Check answers");
  expect(screen.getByText("Course complete")).toBeTruthy();
  await click("Reset preview");
  expect(button(/Locked/)).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
  expect(call).not.toHaveBeenCalled();
});

it("picks approved sections from paged results and refuses unavailable clips", async () => {
  const section = { id: crypto.randomUUID(), title: "Clip", startSeconds: 40, endSeconds: 90, video: { title: "Stream", available: true } };
  call.mockResolvedValueOnce({
    sections: Array.from({ length: 5 }, () => ({ ...section, id: crypto.randomUUID(), video: { ...section.video, available: false } })),
    page: { offset: 0, limit: 5, hasMore: true },
  }).mockResolvedValueOnce({ sections: [section], page: { offset: 5, limit: 5, hasMore: false } });
  render(<Editor adminId={crypto.randomUUID()} initial={course} reload={vi.fn()} />);
  await userEvent.selectOptions(screen.getByLabelText("Add step to Setup"), "section");
  expect((await screen.findAllByRole("button", { name: /Unavailable/ })).every((b) => b.hasAttribute("disabled"))).toBe(true);
  await click("Next");
  await waitFor(() => expect(call).toHaveBeenLastCalledWith("library", expect.objectContaining({ offset: 5 })));
  await click(/Clip/);
  expect(screen.getByRole("link", { name: /Open selected/ }).getAttribute("href")).toContain(section.id);
});

it("checks the shared byte limit before sending an oversized draft", async () => {
  const steps = Array.from({ length: 11 }, () => ({ ...task, id: crypto.randomUUID(), body: "a".repeat(9600) }));
  render(<Editor adminId={crypto.randomUUID()} initial={{ ...course, draft: { ...course.draft, modules: [{ title: "Setup", steps }] } }} reload={vi.fn()} />);
  text("Course title", "Large");
  await click("Save draft");
  expect(screen.getByRole("alert").textContent).toContain("100 KiB");
  expect(call).not.toHaveBeenCalled();
});

it("routes the Courses tab between catalogs and loads only the selected one", async () => {
  const { default: CourseLayout } = await import("@/app/admin/courses/layout");
  call.mockResolvedValue({ courses: [] });
  window.history.replaceState(null, "", "/admin/courses");
  const page = render(<CourseLayout>Video catalog</CourseLayout>);
  expect(screen.getByText("Video catalog")).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
  const url = screen.getByRole("link", { name: "Guided courses" }).getAttribute("href")!;
  window.history.replaceState(null, "", url);
  page.rerender(<CourseLayout>Video catalog</CourseLayout>);
  expect(screen.queryByText("Video catalog")).toBeNull();
  await screen.findByText(/Your drafts/);
  expect(call).toHaveBeenCalledWith("guided-courses");
});

it("counts only required steps and keeps partial checklist ticks while exploring a preview", async () => {
  const optional = { ...task, id: crypto.randomUUID(), title: "Extra", gate: "open", required: false };
  const checklist: GuidedStep = {
    ...task, kind: "checklist", rule: { method: "checklist", items: [{ label: "Prepared", required: true }] },
  };
  const draft = { ...course.draft, description: "Practice the workflow", modules: [{ title: "Plan", steps: [checklist, optional] }] };
  render(<Editor adminId={crypto.randomUUID()} initial={{ ...course, draft }} reload={vi.fn()} />);
  await click("Preview");
  expect(screen.getByText(draft.description)).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuemax")).toBe("1");
  await userEvent.click(screen.getByLabelText("Prepared"));
  await click(/Extra/);
  await click("Skip optional step");
  expect((screen.getByLabelText("Prepared") as HTMLInputElement).checked).toBe(true);
  await click("Confirm");
  expect(screen.getByText("Course complete")).toBeTruthy();
  await click(/Extra/);
  expect(screen.getByText("Course complete")).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
  expect(call).not.toHaveBeenCalled();
});

it("restores incomplete changes after navigation only for the same admin, slug and revision", async () => {
  const open = (adminId: string, initial = course) =>
    render(<Editor adminId={adminId} initial={initial} reload={vi.fn()} />);
  const page = open("author");
  text("Course goal", "Local goal");
  await click("+ Add module");
  page.unmount();
  for (const [admin, initial] of [
    ["another", course], ["author", { ...course, slug: "other" }], ["author", { ...course, revision: 6 }],
  ] as const) {
    const other = open(admin, initial);
    expect(screen.queryByDisplayValue("Local goal")).toBeNull();
    expect(screen.queryByText("Untitled module")).toBeNull();
    other.unmount();
  }
  const restored = open("author");
  expect(screen.getByDisplayValue("Local goal")).toBeTruthy();
  await click(/Untitled module/);
  text("Module title", "Restored");
  call.mockResolvedValueOnce({ ...course, revision: 6 });
  await click("Save draft");
  expect(call).toHaveBeenCalledWith("guided-save", expect.objectContaining({ revision: 5 }));
  restored.unmount();
  open("author");
  expect(screen.queryByDisplayValue("Local goal")).toBeNull();
});

it("keeps the selected grading key until a replacement is explicitly selected", async () => {
  render(<Editor adminId={crypto.randomUUID()} initial={course} reload={vi.fn()} />);
  await click(/Check knowledge/);
  await click("+ Add answer");
  text("Answer 3", "Maybe");
  await userEvent.click(screen.getByLabelText("Correct answer 2"));
  expect(button("Remove answer 2").hasAttribute("disabled")).toBe(true);
  await userEvent.click(screen.getByLabelText("Correct answer 3"));
  await click("Remove answer 2");
  expect((screen.getByLabelText("Answer 2") as HTMLInputElement).value).toBe("Maybe");
  expect((screen.getByLabelText("Correct answer 2") as HTMLInputElement).checked).toBe(true);
  call.mockResolvedValueOnce({ ...course, revision: 6 });
  await click("Save draft");
  expect(call.mock.calls[0]?.[1]).toMatchObject({
    draft: { modules: [{ steps: [task, { rule: { questions: [{ choices: ["Yes", "Maybe"], answer: 1 }] } }] }] },
  });
});
