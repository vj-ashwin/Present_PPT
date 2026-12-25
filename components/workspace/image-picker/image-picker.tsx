/* eslint-disable @next/next/no-img-element -- remote images come from arbitrary, user-selected hosts */
"use client";

import { useState } from "react";
import type { WikimediaImage } from "@/lib/validation/outline-schema";
import type { ImageSearchContext } from "@/lib/visuals/wikimedia";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import { fileLabel, hostFromUrl, titleFromUrl } from "./image-labels";
import { SearchPanel } from "./search-panel";
import { UrlPanel } from "./url-panel";
import { useExternalImage } from "./use-external-image";
import { useImageSearch, type PickerTab } from "./use-image-search";

interface WikimediaImagePickerProps {
  projectId: string;
  initialQuery?: string;
  searchContext?: ImageSearchContext;
  onSelect: (image: WikimediaImage | null) => Promise<boolean> | boolean;
  onClose: () => void;
  currentImage?: WikimediaImage | null;
}

export function WikimediaImagePicker({
  projectId,
  initialQuery,
  searchContext,
  onSelect,
  onClose,
  currentImage,
}: WikimediaImagePickerProps) {
  const [activeTab, setActiveTab] = useState<PickerTab>("wikimedia");
  const search = useImageSearch({
    projectId,
    activeTab,
    initialQuery,
    searchContext,
  });
  const { stockAvailability, stockEnabled, googleEnabled } = search;
  const external = useExternalImage();
  const {
    externalUrl,
    externalCredit,
    externalReady,
    handleExternalUrlChange,
    buildExternalImage,
  } = external;

  const [selectedImage, setSelectedImage] = useState<WikimediaImage | null>(
    currentImage ?? null,
  );

  const toggleSelect = (image: WikimediaImage) => {
    setSelectedImage((prev) => (prev?.url === image.url ? null : image));
  };

  const removeCurrentImage = async () => {
    setSelectedImage(null);
    const removed = await onSelect(null);
    if (removed) onClose();
  };

  const selectedIsCurrent =
    Boolean(selectedImage && currentImage) &&
    selectedImage?.url === currentImage?.url;

  const canConfirm =
    activeTab === "url" ? externalReady : Boolean(selectedImage) && !selectedIsCurrent;

  const handleConfirm = async () => {
    let image: WikimediaImage | null = null;

    if (activeTab === "url") {
      image = buildExternalImage();
    } else if (selectedImage && !selectedIsCurrent) {
      image = selectedImage;
    }

    if (!image) return;

    const saved = await onSelect(image);
    if (saved) onClose();
  };

  const tabs: Array<{ id: PickerTab; label: string }> = [
    { id: "wikimedia", label: "Wikimedia" },
    { id: "url", label: "Paste image URL" },
    ...(stockEnabled ? [{ id: "stock" as const, label: "Stock photos" }] : []),
    ...(googleEnabled ? [{ id: "google" as const, label: "Google Images" }] : []),
  ];
  const panelProps = {
    search,
    selectedUrl: selectedImage?.url,
    onToggle: toggleSelect,
  };

  return (
    <div className="flex flex-col h-full max-h-[85vh] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
        <h3 className="font-semibold text-slate-900">Add an image</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          aria-label="Close"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 px-4" role="tablist" aria-label="Image sources">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              search.setFocusedSearchField(null);
              search.setIsEditingQuery(false);
            }}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              activeTab === tab.id
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Current slide image */}
      {currentImage && (
        <div className="px-4 py-3 border-b border-slate-200 bg-blue-50">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={getDisplayImageUrl(currentImage.thumbnailUrl)}
                alt={fileLabel(currentImage.title)}
                className="w-12 h-12 object-cover rounded border border-slate-200 bg-white"
                referrerPolicy="no-referrer"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900 truncate">
                  Attached: {fileLabel(currentImage.title)}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {currentImage.attribution}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void removeCurrentImage()}
              className="shrink-0 rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
            >
              Remove from slide
            </button>
          </div>
        </div>
      )}

      {/* Tab body */}
      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === "wikimedia" && (
          <SearchPanel
            {...panelProps}
            field="wikimedia"
            source={search.wikimedia}
            placeholder="Short keywords, e.g. 'muscle tissue' or 'fish gills'"
            hint="Scanned PDF/DjVu books are filtered out. Wikipedia article lead images are included automatically."
            noResults="No images found. Try shorter, more specific keywords."
            prompt="Search Wikimedia Commons and Wikipedia for diagrams, photos, and illustrations."
          />
        )}

        {activeTab === "url" && <UrlPanel external={external} />}

        {activeTab === "stock" && stockEnabled && (
          <SearchPanel
            {...panelProps}
            field="stock"
            source={search.stock}
            placeholder="Search free stock photos, e.g. 'fish processing'"
            hint={`Free stock photography from ${[
              stockAvailability?.pexels ? "Pexels" : "",
              stockAvailability?.pixabay ? "Pixabay" : "",
            ]
              .filter(Boolean)
              .join(" and ")}.`}
            noResults="No stock photos found. Try a broader keyword."
            prompt="Search free stock photography for clean high-resolution images."
          />
        )}

        {activeTab === "google" && googleEnabled && (
          <SearchPanel
            {...panelProps}
            field="google"
            source={search.google}
            placeholder="Search Google Images, e.g. 'OTEC plant diagram'"
            hint="Results come from Google Images and are third-party. Check you may reuse an image before attaching it; it is copied into your project storage when you attach it."
            noResults="No Google images found. Try different keywords."
            prompt="Search Google Images for diagrams, photos, and illustrations."
          />
        )}
      </div>

      {/* Selected summary */}
      {(activeTab === "url" ? externalReady : Boolean(selectedImage)) && (
        <div className="mx-4 mb-2 flex items-center gap-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
          <img
            src={getDisplayImageUrl(
              activeTab === "url"
                ? externalUrl.trim()
                : selectedImage?.thumbnailUrl ?? "",
            )}
            alt="Selected image"
            className="w-10 h-10 object-cover rounded border border-blue-200 bg-white"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900 truncate">
              {activeTab === "url"
                ? titleFromUrl(externalUrl)
                : fileLabel(selectedImage?.title ?? "Selected image")}
            </p>
            <p className="text-xs text-slate-500 truncate">
              {activeTab === "url"
                ? externalCredit.trim() || `External image from ${hostFromUrl(externalUrl)}`
                : selectedImage?.attribution}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (activeTab === "url") {
                handleExternalUrlChange("");
              } else {
                setSelectedImage(null);
              }
            }}
            className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Deselect
          </button>
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={!canConfirm}
          className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
        >
          {activeTab === "url"
            ? "Attach pasted image"
            : currentImage
              ? "Replace image"
              : "Attach image"}
        </button>
      </div>

      <div className="px-4 pb-3 text-xs text-slate-500">
        {activeTab === "google"
          ? "Google Images results are third-party: verify reuse rights. The source site is kept as attribution."
          : activeTab === "stock"
          ? "Stock photos keep their provider license and photographer credit."
          : "Wikimedia images store license and attribution with the slide. External URLs store your credit."}
      </div>
    </div>
  );
}
