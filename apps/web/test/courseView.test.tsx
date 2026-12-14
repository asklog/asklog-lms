import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CourseView } from "@/components/course/CourseView";
import { courseDetails, lessonProgress } from "@/lib/fixtures";
import type { CourseDetail } from "@/lib/types";

const course = courseDetails[0]!;
const progress = lessonProgress["postgres-in-production"]!;
const viewer = { id: "u1", name: "Learner" };

describe("CourseView", () => {
  it("asks a signed-out visitor to sign in, coming back to the course", () => {
    render(<CourseView course={course} progress={{ done: [], resume: null }} viewer={null} />);
    expect(screen.getByRole("link", { name: "Sign in to start" }).getAttribute("href")).toBe(
      "/sign-in?next=%2Fcourse%3Fslug%3Dpostgres-in-production&intent=start-course",
    );
  });

  it("asks a signed-out visitor to sign in from a lesson row too", () => {
    render(<CourseView course={course} progress={{ done: [], resume: null }} viewer={null} />);
    const first = screen.getByRole("link", { name: /Serverless runs Postgres out of connections/ });
    expect(first.getAttribute("href")).toBe("/sign-in?next=%2Fcourse%3Fslug%3Dpostgres-in-production&intent=start-course");
  });

  it("keeps the outline and offers a retry when progress cannot be loaded", () => {
    let retried = false;
    render(
      <CourseView
        course={course}
        progress={{ done: [], resume: null }}
        viewer={null}
        account={{ status: "error", retry: () => (retried = true) }}
      />,
    );
    expect(screen.getByRole("heading", { name: /Pooling/ })).toBeTruthy();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(retried).toBe(true);
    expect(screen.queryByRole("link", { name: "Sign in to start" })).toBeNull();
    // With no account to ask, the lessons play on YouTube, and the notice says progress is not kept.
    expect(screen.getByText(/progress will not be saved/)).toBeTruthy();
    const first = screen.getByRole("link", { name: /Serverless runs Postgres out of connections/ });
    expect(first.getAttribute("href")).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=/);
  });

  it("resumes the lesson in the player", () => {
    render(<CourseView course={course} progress={progress} viewer={viewer} />);
    // The player picks up the saved place itself.
    expect(screen.getByRole("link", { name: /Resume/ }).getAttribute("href")).toBe(
      "/learn?course=postgres-in-production&lesson=lesson-6",
    );
  });

  it("offers no action when no lesson can play", () => {
    const none: CourseDetail = {
      ...course,
      modules: [{ id: "m", title: "Gone", lessons: [{ kind: "unavailable", id: "l", title: "Gone", reason: "removed" }] }],
    };
    render(<CourseView course={none} progress={{ done: [], resume: null }} viewer={viewer} />);
    expect(screen.getAllByText("No lesson in this course can play right now.").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Course finished/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Start course|Resume/ })).toBeNull();
  });
});
