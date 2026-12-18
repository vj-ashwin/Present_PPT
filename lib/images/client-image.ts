export const UPLOAD_MAX_DIMENSION = 1920;
export const UPLOAD_TARGET_BYTES = 3.8 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export class ImagePrepareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImagePrepareError";
  }
}

export function isAcceptedImageType(type: string): boolean {
  return ACCEPTED_IMAGE_TYPES.includes(type.toLowerCase());
}

/** Scales to fit inside `max` on the long side without enlarging. */
export function fitDimensions(
  width: number,
  height: number,
  max = UPLOAD_MAX_DIMENSION,
): { width: number; height: number } {
  const longSide = Math.max(width, height);
  if (longSide <= max) return { width, height };
  const scale = max / longSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * True when the user is typing into a field. Pastes there belong to the
 * field and must never be turned into a slide image.
 */
export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as {
    tagName?: string;
    isContentEditable?: boolean;
    type?: string;
  };
  const tag = element.tagName?.toLowerCase();
  if (tag === "textarea" || tag === "select") return true;
  if (tag === "input") {
    const type = (element.type ?? "text").toLowerCase();
    return !["button", "checkbox", "radio", "submit", "file", "range"].includes(
      type,
    );
  }
  return element.isContentEditable === true;
}

export interface ClipboardLike {
  items?: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }>;
  files?: ArrayLike<File>;
}

/** Returns the first accepted image from a paste/drop payload, if any. */
export function extractImageFile(data: ClipboardLike | null | undefined): File | null {
  if (!data) return null;
  if (data.items) {
    for (let index = 0; index < data.items.length; index += 1) {
      const item = data.items[index];
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }
  if (data.files) {
    for (let index = 0; index < data.files.length; index += 1) {
      if (data.files[index].type.startsWith("image/")) return data.files[index];
    }
  }
  return null;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new ImagePrepareError("Could not encode the image.")),
      type,
      quality,
    );
  });
}

function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext("2d");
  if (!context) return false;
  const sample = fitDimensions(canvas.width, canvas.height, 256);
  const probe = document.createElement("canvas");
  probe.width = sample.width;
  probe.height = sample.height;
  const probeContext = probe.getContext("2d");
  if (!probeContext) return false;
  probeContext.drawImage(canvas, 0, 0, sample.width, sample.height);
  const { data } = probeContext.getImageData(0, 0, sample.width, sample.height);
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 255) return true;
  }
  return false;
}

/**
 * Validates, downscales to 1920 px, and re-encodes (JPEG, or PNG when the
 * image has transparency) so the upload fits Vercel's ~4.5 MB request limit.
 */
export async function prepareImageForUpload(file: File): Promise<File> {
  if (!isAcceptedImageType(file.type)) {
    throw new ImagePrepareError("Only PNG, JPEG, and WebP images are supported.");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImagePrepareError("That image could not be read. Try another file.");
  }

  try {
    let { width, height } = fitDimensions(bitmap.width, bitmap.height);
    const baseName = file.name.replace(/\.[^.]+$/, "") || "slide-image";

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new ImagePrepareError("Your browser cannot process images.");
      context.drawImage(bitmap, 0, 0, width, height);

      const transparent = file.type !== "image/jpeg" && hasTransparency(canvas);
      const type = transparent ? "image/png" : "image/jpeg";
      const qualities = transparent ? [undefined] : [0.9, 0.8, 0.7, 0.6];

      for (const quality of qualities) {
        const blob = await canvasToBlob(canvas, type, quality);
        if (blob.size <= UPLOAD_TARGET_BYTES) {
          return new File([blob], `${baseName}.${transparent ? "png" : "jpg"}`, {
            type,
          });
        }
      }

      width = Math.max(1, Math.round(width * 0.8));
      height = Math.max(1, Math.round(height * 0.8));
    }

    throw new ImagePrepareError(
      "This image is too large to upload even after shrinking. Try a smaller image.",
    );
  } finally {
    bitmap.close();
  }
}
