import { describe, it, expect } from "vitest";
import {
  youtubeUrlSchema,
  articleUrlSchema,
} from "@/lib/validation/source-schema";

describe("YouTube URL Schema", () => {
  describe("valid URLs", () => {
    it("accepts youtube.com/watch?v= with 11-char ID", () => {
      const result = youtubeUrlSchema.safeParse("https://www.youtube.com/watch?v=abcdefghijk");
      expect(result.success).toBe(true);
    });

    it("accepts youtu.be/11-char ID", () => {
      const result = youtubeUrlSchema.safeParse("https://youtu.be/abcdefghijk");
      expect(result.success).toBe(true);
    });

    it("accepts youtube.com/shorts/11-char ID", () => {
      const result = youtubeUrlSchema.safeParse("https://www.youtube.com/shorts/abcdefghijk");
      expect(result.success).toBe(true);
    });

    it("accepts youtube.com with playlist params but valid v", () => {
      const result = youtubeUrlSchema.safeParse(
        "https://www.youtube.com/watch?v=abcdefghijk&list=PL..."
      );
      expect(result.success).toBe(true);
    });
  });

  describe("invalid URLs", () => {
    it("rejects channels", () => {
      const result = youtubeUrlSchema.safeParse(
        "https://www.youtube.com/channel/abcdefghi"
      );
      expect(result.success).toBe(false);
    });

    it("rejects playlists", () => {
      const result = youtubeUrlSchema.safeParse(
        "https://www.youtube.com/playlist?list=PLabcdefghi"
      );
      expect(result.success).toBe(false);
    });

    it("rejects non-http(s) schemes", () => {
      const result = youtubeUrlSchema.safeParse("ftp://example.com/video");
      expect(result.success).toBe(false);
    });

    it("rejects youtube.com without v param", () => {
      const result = youtubeUrlSchema.safeParse("https://www.youtube.com/home");
      expect(result.success).toBe(false);
    });

    it("rejects youtu.be without valid 11-char ID", () => {
      const result = youtubeUrlSchema.safeParse("https://youtu.be/short");
      expect(result.success).toBe(false);
    });
  });
});

describe("Article URL Schema", () => {
  describe("valid URLs", () => {
    it("accepts http:// example", () => {
      const result = articleUrlSchema.safeParse("http://example.com/article");
      expect(result.success).toBe(true);
    });

    it("accepts https:// example", () => {
      const result = articleUrlSchema.safeParse("https://example.com/article");
      expect(result.success).toBe(true);
    });
  });

  describe("invalid URLs", () => {
    it("rejects file: scheme", () => {
      const result = articleUrlSchema.safeParse("file:///path/to/file");
      expect(result.success).toBe(false);
    });

    it("rejects javascript: scheme", () => {
      const result = articleUrlSchema.safeParse("javascript:alert('x')");
      expect(result.success).toBe(false);
    });

    it("rejects data: scheme", () => {
      const result = articleUrlSchema.safeParse("data:text/html,<p>test</p>");
      expect(result.success).toBe(false);
    });

    it("blocks localhost (SSRF)", () => {
      const result = articleUrlSchema.safeParse("http://127.0.0.1/secret");
      expect(result.success).toBe(false);
    });

    it("blocks 10.x private IP (SSRF)", () => {
      const result = articleUrlSchema.safeParse("http://10.0.0.1/page");
      expect(result.success).toBe(false);
    });

    it("blocks 192.168.x private IP (SSRF)", () => {
      const result = articleUrlSchema.safeParse("http://192.168.1.1/page");
      expect(result.success).toBe(false);
    });

    it("blocks 169.254.x link-local (SSRF)", () => {
      const result = articleUrlSchema.safeParse("http://169.254.0.1/page");
      expect(result.success).toBe(false);
    });

    it("blocks 172.16-31.x private IP (SSRF)", () => {
      const result = articleUrlSchema.safeParse("http://172.16.0.1/page");
      expect(result.success).toBe(false);
    });

    it("rejects YouTube domains with message to use YouTube input", () => {
      const result = articleUrlSchema.safeParse("https://www.youtube.com/watch?v=abc");
      expect(result.success).toBe(false);
    });
  });
});