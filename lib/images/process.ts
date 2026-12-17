import "server-only";

import sharp from "sharp";

export type DetectedImageType = "png" | "jpeg" | "webp" | "gif";

export const STORED_IMAGE_MAX_DIMENSION = 1920;
const MAX_INPUT_PIXELS = 50_000_000;

const CONTENT_TYPES = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
} as const;

const EXTENSIONS = { png: "png", jpeg: "jpg", webp: "webp" } as const;

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageValidationError";
  }
}

/** Detects the real format from magic bytes; the client MIME is never trusted. */
export function detectImageType(bytes: Uint8Array): DetectedImageType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "jpeg";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "webp";
  }
  if (
    bytes.length >= 6 &&
    (String.fromCharCode(...bytes.slice(0, 6)) === "GIF87a" ||
      String.fromCharCode(...bytes.slice(0, 6)) === "GIF89a")
  ) {
    return "gif";
  }
  return null;
}

export interface StoredImageData {
  buffer: Buffer;
  contentType: "image/png" | "image/jpeg" | "image/webp";
  extension: "png" | "jpg" | "webp";
  width: number;
  height: number;
}

/**
 * Validates and re-encodes an image for storage: strips metadata (EXIF/GPS),
 * applies orientation, caps the long side, and rejects anything that is not a
 * real png/jpeg/webp (or gif when `allowGif`, converted to png). SVG and every
 * other type fail the magic-byte check.
 */
export async function prepareStoredImage(
  input: Buffer,
  options: { allowGif?: boolean } = {},
): Promise<StoredImageData> {
  const detected = detectImageType(input);
  if (!detected || (detected === "gif" && !options.allowGif)) {
    throw new ImageValidationError(
      "Only PNG, JPEG, and WebP images are supported.",
    );
  }

  const target = detected === "gif" ? "png" : detected;

  try {
    const pipeline = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: STORED_IMAGE_MAX_DIMENSION,
        height: STORED_IMAGE_MAX_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      });
    const encoded =
      target === "png"
        ? pipeline.png()
        : target === "jpeg"
          ? pipeline.jpeg({ quality: 88 })
          : pipeline.webp({ quality: 88 });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });

    return {
      buffer: data,
      contentType: CONTENT_TYPES[target],
      extension: EXTENSIONS[target],
      width: info.width,
      height: info.height,
    };
  } catch {
    throw new ImageValidationError(
      "The image could not be read. Try another PNG, JPEG, or WebP file.",
    );
  }
}

export interface PowerPointImage {
  base64: string;
  contentType: "image/png" | "image/jpeg";
  width: number;
  height: number;
}

/** PowerPoint renders PNG and JPEG reliably; WebP and GIF are converted to PNG. */
export async function toPowerPointImage(
  input: Buffer,
): Promise<PowerPointImage> {
  const detected = detectImageType(input);
  if (!detected) {
    throw new ImageValidationError("The image format is not supported.");
  }

  const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).rotate();

  if (detected === "png" || detected === "jpeg") {
    const { data, info } = await image.toBuffer({ resolveWithObject: true });
    return {
      base64: data.toString("base64"),
      contentType: detected === "png" ? "image/png" : "image/jpeg",
      width: info.width,
      height: info.height,
    };
  }

  const { data, info } = await image.png().toBuffer({ resolveWithObject: true });
  return {
    base64: data.toString("base64"),
    contentType: "image/png",
    width: info.width,
    height: info.height,
  };
}
