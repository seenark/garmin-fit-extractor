import { afterEach, describe, expect, test } from "bun:test";

import { getCurrentUser, googleLoginUrl } from "./api";
import { PRIVACY_VERSION } from "./privacy";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("API client", () => {


  test("turns the standard error envelope into ApiError", async () => {
    globalThis.fetch = (async () =>
      Response.json(
        { error: { code: "INVALID_VIEW", message: "view must be normalized or raw." } },
        { status: 400 },
      )) as unknown as typeof fetch;

    await expect(getCurrentUser()).rejects.toMatchObject({
      status: 400,
      code: "INVALID_VIEW",
      message: "view must be normalized or raw.",
    });
  });

  test("the login URL always carries the Privacy Policy version, and the OAuth continue token when given", () => {
    expect(googleLoginUrl()).toBe(`/api/v1/auth/login?consent=${PRIVACY_VERSION}`);
    expect(googleLoginUrl("a b")).toBe(`/api/v1/auth/login?consent=${PRIVACY_VERSION}&continue=a+b`);
  });
});
