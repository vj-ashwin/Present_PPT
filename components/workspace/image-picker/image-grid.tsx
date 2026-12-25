/* eslint-disable @next/next/no-img-element -- remote images come from arbitrary, user-selected hosts */
import type { WikimediaImage } from "@/lib/validation/outline-schema";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import { fileLabel } from "./image-labels";

interface ImageGridProps {
  images: WikimediaImage[];
  selectedUrl: string | undefined;
  onToggle: (image: WikimediaImage) => void;
}

export function ImageGrid({ images, selectedUrl, onToggle }: ImageGridProps) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {images.map((image, index) => {
        const isSelected = selectedUrl === image.url;
        return (
          <button
            key={`${image.url}-${index}`}
            type="button"
            onClick={() => onToggle(image)}
            className={`relative aspect-square rounded-lg border-2 overflow-hidden transition-all ${
              isSelected
                ? "border-blue-600 ring-2 ring-blue-600/20"
                : "border-slate-200 hover:border-slate-300"
            }`}
            aria-pressed={isSelected}
            title={fileLabel(image.title)}
          >
            <img
              src={getDisplayImageUrl(image.thumbnailUrl)}
              alt={fileLabel(image.title)}
              className="w-full h-full object-cover"
              loading="lazy"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-black/50 opacity-0 hover:opacity-100 transition-opacity flex items-end p-2">
              <p className="text-white text-xs truncate w-full">
                {fileLabel(image.title)}
              </p>
            </div>
            {isSelected && (
              <div className="absolute top-1 right-1 rounded-full bg-blue-600 p-0.5">
                <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
