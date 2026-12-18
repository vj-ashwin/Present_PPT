"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { Upload } from "lucide-react";
import {
  ACCEPTED_IMAGE_TYPES,
  extractImageFile,
  isEditableTarget,
} from "@/lib/images/client-image";
import type { Slide } from "@/lib/validation/slide-schema";
import { WikimediaImageDisplay } from "./wikimedia-image-picker";
import { layoutShowsVisual } from "@/lib/visuals/resolve-slide-visual";
import type { SlideImageController } from "./use-slide-image";

interface SlideImagePanelProps {
  slide: Slide;
  controller?: SlideImageController;
  onChange: (patch: Partial<Slide>) => void;
  onOpenPicker: () => void;
}

/**
 * Image controls for one slide: upload button, clipboard paste (only while
 * this panel has focus and never inside text fields), drag and drop, and the
 * stock/URL picker. The panel follows the app theme; the slide canvas keeps
 * its own slide theme.
 */
export function SlideImagePanel({
  slide,
  controller,
  onChange,
  onOpenPicker,
}: SlideImagePanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const stored = slide.storedImage;
  const busy = controller?.busy ?? false;

  const handleFile = (file: File | null, source: "upload" | "paste") => {
    if (!file || !controller) return;
    void controller.upload(file, source);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (isEditableTarget(event.target)) return;
    const file = extractImageFile(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    handleFile(file, "paste");
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    handleFile(extractImageFile(event.dataTransfer), "upload");
  };

  const removeImage = () => {
    if (stored && controller) {
      void controller.remove();
      return;
    }
    onChange({ image: undefined });
  };

  return (
    <div className="border-t border-slate-100 pt-4">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-700">Image</span>
        {stored || slide.image ? (
          <button
            type="button"
            onClick={removeImage}
            disabled={busy}
            className="text-xs font-medium text-red-700 underline underline-offset-4 hover:text-red-800 disabled:opacity-50"
          >
            Remove
          </button>
        ) : null}
      </div>

      <div
        tabIndex={0}
        role="group"
        aria-label="Slide image. Paste an image here or drop a file."
        onPaste={handlePaste}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`mt-2 rounded-md border border-dashed p-3 outline-none transition-colors focus:ring-2 focus:ring-blue-200 ${
          dragging
            ? "border-blue-600 bg-blue-50"
            : "border-slate-300 focus:border-blue-600"
        }`}
      >
        {stored ? (
          <div className="flex gap-3">
            {stored.displayUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={stored.displayUrl}
                alt={stored.alt || slide.title}
                className="h-20 w-28 shrink-0 rounded border border-slate-200 bg-slate-50 object-contain"
              />
            ) : (
              <div className="flex h-20 w-28 shrink-0 items-center justify-center rounded border border-amber-300 bg-amber-50 p-1 text-center text-xs text-amber-900">
                Image could not be loaded
              </div>
            )}
            <div className="min-w-0 text-xs text-slate-600">
              <p className="font-medium text-slate-800">
                {stored.source === "external"
                  ? "Imported image"
                  : stored.source === "paste"
                    ? "Pasted image"
                    : "Uploaded image"}
              </p>
              <p>
                {stored.width} × {stored.height}px
              </p>
              {stored.attribution ? (
                <p className="break-words">{stored.attribution}</p>
              ) : null}
              {stored.license ? (
                <p className="text-amber-800">{stored.license}</p>
              ) : null}
            </div>
          </div>
        ) : slide.image ? (
          <WikimediaImageDisplay image={slide.image} onChange={onOpenPicker} />
        ) : (
          <p className="text-xs text-slate-500">
            Paste (Ctrl+V / Cmd+V) an image while this box is focused, drop a
            file here, or use a button below.
          </p>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {controller ? (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Upload image
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenPicker}
            disabled={busy}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            {stored || slide.image ? "Change image" : "Search or add by URL"}
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES.join(",")}
          className="hidden"
          aria-label="Upload slide image"
          onChange={(event) => {
            handleFile(event.target.files?.[0] ?? null, "upload");
            event.target.value = "";
          }}
        />
      </div>

      {(stored || slide.image) && !layoutShowsVisual(slide.layout) ? (
        <p
          role="status"
          className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        >
          This layout does not display images, so the image will not appear in
          the preview or the .pptx. Switch to Definition or Two-column to show
          it.
        </p>
      ) : null}

      {controller?.error ? (
        <div
          role="alert"
          className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          <p>{controller.error.message}</p>
          <div className="mt-1 flex gap-3">
            {controller.error.retry ? (
              <button
                type="button"
                onClick={controller.error.retry}
                className="font-medium underline underline-offset-4"
              >
                Retry
              </button>
            ) : null}
            <button
              type="button"
              onClick={controller.clearError}
              className="font-medium underline underline-offset-4"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
