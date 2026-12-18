import { describe, expect, it } from "vitest";
import {
  extractImageFile,
  fitDimensions,
  isAcceptedImageType,
  isEditableTarget,
} from "@/lib/images/client-image";

describe("paste and drop handling", () => {
  it("ignores pastes into text inputs, textareas, selects and editable regions", () => {
    expect(isEditableTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isEditableTarget({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isEditableTarget({ tagName: "INPUT" })).toBe(true);
    expect(isEditableTarget({ tagName: "SELECT" })).toBe(true);
    expect(isEditableTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("allows pastes on the focused panel, buttons, and file inputs", () => {
    expect(isEditableTarget({ tagName: "DIV" })).toBe(false);
    expect(isEditableTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isEditableTarget({ tagName: "INPUT", type: "file" })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it("extracts the first image from clipboard items or files", () => {
    const image = new File(["x"], "p.png", { type: "image/png" });
    expect(
      extractImageFile({
        items: [
          { kind: "string", type: "text/plain", getAsFile: () => null },
          { kind: "file", type: "image/png", getAsFile: () => image },
        ],
      }),
    ).toBe(image);
    expect(extractImageFile({ files: [image] })).toBe(image);
    expect(
      extractImageFile({
        items: [{ kind: "string", type: "text/plain", getAsFile: () => null }],
      }),
    ).toBeNull();
    expect(extractImageFile(null)).toBeNull();
  });

  it("validates types and downscales to 1920 px without enlarging", () => {
    expect(isAcceptedImageType("image/webp")).toBe(true);
    expect(isAcceptedImageType("image/svg+xml")).toBe(false);
    expect(fitDimensions(4000, 2000)).toEqual({ width: 1920, height: 960 });
    expect(fitDimensions(800, 600)).toEqual({ width: 800, height: 600 });
  });
});
