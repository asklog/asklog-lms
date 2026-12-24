import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AdminGate } from "@/components/admin/AdminGate";
import { adminCall } from "@/lib/admin";
import { useSession } from "@/lib/auth";

vi.mock("@/lib/site", () => ({ SAMPLE_DATA: true, API_URL: "https://example.invalid" }));
vi.mock("@/lib/auth", () => ({ useSession: vi.fn() }));

it("never mounts live auth or admin pages and refuses even direct writes on the sample site", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    render(<AdminGate>Admin editor</AdminGate>);
    expect(screen.getByText("Admin is unavailable in the sample site")).toBeTruthy();
    expect(screen.queryByText("Admin editor")).toBeNull();
    expect(useSession).not.toHaveBeenCalled();
    await expect(adminCall("course-update", {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});
