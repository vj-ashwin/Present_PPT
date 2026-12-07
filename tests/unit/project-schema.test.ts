import { describe, it, expect } from "vitest";
import { createProjectRequestSchema } from "@/lib/validation/project-schema";

describe("createProjectRequestSchema", () => {
  it("accepts valid project details and trims text fields", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "  Chapter 1: Introduction  ",
      subject: "  Machine Learning  ",
      durationMinutes: 45,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        title: "Chapter 1: Introduction",
        subject: "Machine Learning",
        durationMinutes: 45,
      });
    }
  });

  it("coerces a numeric string duration", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "Lecture",
      subject: "Databases",
      durationMinutes: "90",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.durationMinutes).toBe(90);
    }
  });

  it("rejects an empty title", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "   ",
      subject: "Databases",
      durationMinutes: 45,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe("Title is required.");
    }
  });

  it("rejects a title longer than 100 characters", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "x".repeat(101),
      subject: "Databases",
      durationMinutes: 45,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        "Title must be under 100 characters.",
      );
    }
  });

  it("rejects an empty subject", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "Lecture",
      subject: "",
      durationMinutes: 45,
    });

    expect(result.success).toBe(false);
  });

  it("rejects a duration below 5 minutes", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "Lecture",
      subject: "Databases",
      durationMinutes: 4,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        "Duration must be at least 5 minutes.",
      );
    }
  });

  it("rejects a duration above 600 minutes", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "Lecture",
      subject: "Databases",
      durationMinutes: 601,
    });

    expect(result.success).toBe(false);
  });

  it("rejects a fractional duration", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "Lecture",
      subject: "Databases",
      durationMinutes: 45.5,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        "Duration must be a whole number of minutes.",
      );
    }
  });

  it("rejects a non-numeric duration", () => {
    const result = createProjectRequestSchema.safeParse({
      title: "Lecture",
      subject: "Databases",
      durationMinutes: "forty-five",
    });

    expect(result.success).toBe(false);
  });
});
