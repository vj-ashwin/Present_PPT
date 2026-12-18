/* eslint-disable @next/next/no-img-element -- remote images come from arbitrary, user-selected hosts */
"use client";

import { useState } from "react";
import type { WikimediaImage } from "@/lib/validation/outline-schema";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import { fileLabel } from "./image-labels";


/**
 * Inline image display with attribution
 */
export function WikimediaImageDisplay({
  image,
  onChange,
  onRemove,
}: {
  image: WikimediaImage;
  onChange?: () => void;
  onRemove?: () => void;
}) {
  const [failedPrimary, setFailedPrimary] = useState(false);
  const [failedFallback, setFailedFallback] = useState(false);
  const primaryUrl = getDisplayImageUrl(image.url);
  const fallbackUrl = getDisplayImageUrl(image.thumbnailUrl);
  const hasFallback = fallbackUrl !== primaryUrl;
  const displayUrl = failedPrimary && hasFallback ? fallbackUrl : primaryUrl;
  const unavailable = failedPrimary && (!hasFallback || failedFallback);

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="aspect-video relative flex items-center justify-center bg-slate-50">
        {unavailable ? (
          <div className="px-6 text-center">
            <p className="text-sm font-semibold text-slate-700">
              Image unavailable
            </p>
            <p className="mt-1 text-xs text-slate-500">
              The provider no longer serves this image. Choose another one.
            </p>
          </div>
        ) : (
          <img
            src={displayUrl}
            alt={fileLabel(image.title)}
            className="w-full h-full object-contain p-2"
            referrerPolicy="no-referrer"
            onError={() =>
              failedPrimary ? setFailedFallback(true) : setFailedPrimary(true)
            }
          />
        )}
      </div>
      <div className="p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium text-slate-900 truncate">
              {fileLabel(image.title)}
            </p>
            <p className="text-xs text-slate-500 truncate">{image.attribution}</p>
            {image.description && (
              <p className="text-xs text-slate-500 truncate">{image.description}</p>
            )}
          </div>
          <div className="flex shrink-0 gap-1">
            {onChange && (
              <button
                type="button"
                onClick={onChange}
                className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Change
              </button>
            )}
            {onRemove && (
              <button
                type="button"
                onClick={onRemove}
                className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-50"
              >
                Remove
              </button>
            )}
          </div>
        </div>
        {image.licenseUrl && (
          <a
            href={image.licenseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-blue-600 hover:text-blue-800 underline"
          >
            View license: {image.license}
          </a>
        )}
        {!image.licenseUrl && (
          <p className="text-xs text-slate-500">{image.license}</p>
        )}
      </div>
    </div>
  );
}

