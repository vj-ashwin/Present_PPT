import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { errorBody } from "@/lib/api/error-body";
import { errorResponse, ApiError } from "@/lib/firebase/api-auth";

describe("API error format", () => {
  it("builds { code, message, retryable } and mirrors error", () => {
    expect(errorBody(404, "Missing")).toEqual({
      code: "NOT_FOUND",
      message: "Missing",
      error: "Missing",
      retryable: false,
    });
    expect(errorBody(503, "Busy").retryable).toBe(true);
  });

  it("keeps extra fields and explicit codes", () => {
    const body = errorBody(422, "Bad", { code: "X", retryable: true, source: 1 });
    expect(body).toMatchObject({ code: "X", retryable: true, source: 1 });
  });

  it("normalizes ApiError and unknown errors", async () => {
    const known = await errorResponse(new ApiError("Nope", 409)).json();
    expect(known).toMatchObject({ code: "CONFLICT", message: "Nope", retryable: false });
    const unknown = await errorResponse(new Error("boom")).json();
    expect(unknown).toMatchObject({ code: "SERVER_ERROR", retryable: true });
  });
});
