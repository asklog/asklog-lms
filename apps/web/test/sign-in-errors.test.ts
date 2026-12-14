import { describe, expect, it } from "vitest";
import { describeError } from "@/app/sign-in/SignIn";

// The codes the api sends back to /sign-in?error=, as better-auth spells them.
describe("describeError", () => {
  it("explains a link that was used or ran out", () => {
    expect(describeError("INVALID_TOKEN")).toMatch(/expired or was already used/);
  });

  it("explains a provider address the provider has not verified", () => {
    expect(describeError("email_not_verified")).toMatch(/not verified/);
    expect(describeError("account_not_linked")).toMatch(/emailed link/);
  });

  it("explains a way of signing in that is off", () => {
    expect(describeError("oauth_provider_not_found")).toMatch(/not available/);
  });

  it("falls back to a plain retry", () => {
    expect(describeError("internal_server_error")).toBe("Sign-in did not finish. Try again.");
  });
});
