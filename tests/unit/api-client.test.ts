import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase/client", () => ({
  getFirebaseAuth: () => ({
    currentUser: { getIdToken: async () => "test-token" },
  }),
}));

import {
  ApiClientError,
  apiFetch,
  isProvidersBusyError,
} from "@/lib/api/client";

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("apiFetch error messages", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("surfaces a safe API error message from the JSON body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: "Could not read this article.",
            source: { id: "source-1", status: "failed" },
          },
          422,
        ),
      ),
    );

    const error = await apiFetch("/api/projects/p1/sources").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).message).toBe(
      "Could not read this article.",
    );
    expect((error as ApiClientError).status).toBe(422);
    expect((error as ApiClientError).body).toMatchObject({
      source: { id: "source-1", status: "failed" },
    });
  });

  it("shows a safe message instead of raw HTML when the server returns 500", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            "<!doctype html><html><body><pre>Internal Server Error</pre></body></html>",
            {
              status: 500,
              headers: { "content-type": "text/html; charset=utf-8" },
            },
          ),
      ),
    );

    await expect(apiFetch("/api/projects/p1/sources")).rejects.toMatchObject({
      message: "The server could not complete this request. Please try again.",
      status: 500,
    });
  });

  it("surfaces short plain-text API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("Route not found.", {
            status: 404,
            headers: { "content-type": "text/plain; charset=utf-8" },
          }),
      ),
    );

    await expect(apiFetch("/api/missing")).rejects.toMatchObject({
      message: "Route not found.",
      status: 404,
    });
  });

  it("keeps a short fallback for other non-JSON failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 400 })),
    );

    await expect(apiFetch("/api/bad")).rejects.toMatchObject({
      message: "Request failed with status 400.",
      status: 400,
    });
  });

  it("surfaces the message, code, and retry delay for a busy provider response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            code: "PROVIDERS_BUSY",
            message:
              "The AI service is busy right now. Your daily outline credit was not used. Please try again in a minute.",
            retryAfterSeconds: 45,
          },
          503,
        ),
      ),
    );

    const error = await apiFetch("/api/projects/p1/outline", {
      method: "POST",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiClientError);
    expect(isProvidersBusyError(error)).toBe(true);
    expect(error).toMatchObject({
      status: 503,
      code: "PROVIDERS_BUSY",
      retryAfterSeconds: 45,
      message:
        "The AI service is busy right now. Your daily outline credit was not used. Please try again in a minute.",
    });
  });

  it("prefers message over error when both are present", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ message: "Primary message", error: "Legacy error" }, 400),
      ),
    );

    await expect(apiFetch("/api/projects/p1/slides")).rejects.toMatchObject({
      message: "Primary message",
      status: 400,
    });
  });

  it("classifies an invalid-key response as not a busy-provider error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            code: "INVALID_API_KEY",
            error:
              "Your API key was rejected by Gemini. Update or remove it in Settings and try again.",
          },
          400,
        ),
      ),
    );

    const error = await apiFetch("/api/projects/p1/outline").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).code).toBe("INVALID_API_KEY");
    expect(isProvidersBusyError(error)).toBe(false);
  });
});
