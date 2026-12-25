"use client";

import { useState } from "react";
import type { WikimediaImage } from "@/lib/validation/outline-schema";
import { hostFromUrl, titleFromUrl } from "./image-labels";

type ExternalStatus = "idle" | "loading" | "ok" | "error";

/** An image pasted by address, checked by loading it. */
export function useExternalImage() {
  // Pasted external URL
  const [externalUrl, setExternalUrl] = useState("");
  const [externalCaption, setExternalCaption] = useState("");
  const [externalCredit, setExternalCredit] = useState("");
  const [externalStatus, setExternalStatus] = useState<ExternalStatus>("idle");
  const [externalError, setExternalError] = useState<string | null>(null);
  const [externalDimensions, setExternalDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const handleExternalUrlChange = (value: string) => {
    setExternalUrl(value);
    setExternalDimensions(null);
    setExternalError(null);
    setExternalStatus(/^https:\/\//i.test(value.trim()) ? "loading" : "idle");
  };

  const externalIsHttps = /^https:\/\//i.test(externalUrl.trim());
  const externalReady = externalIsHttps && externalStatus === "ok";

  const buildExternalImage = (): WikimediaImage | null => {
    const url = externalUrl.trim();
    if (!/^https:\/\//i.test(url) || externalStatus !== "ok") return null;

    return {
      title: titleFromUrl(url),
      url,
      thumbnailUrl: url,
      ...(externalDimensions
        ? { width: externalDimensions.width, height: externalDimensions.height }
        : {}),
      license: "External image (verify reuse rights)",
      attribution:
        externalCredit.trim() || `External image from ${hostFromUrl(url)}`,
      description: externalCaption.trim() || undefined,
      source: "external",
    };
  };

  return {
    externalUrl,
    externalCaption,
    setExternalCaption,
    externalCredit,
    setExternalCredit,
    externalStatus,
    setExternalStatus,
    externalError,
    setExternalError,
    setExternalDimensions,
    externalIsHttps,
    externalReady,
    handleExternalUrlChange,
    buildExternalImage,
  };
}

export type ExternalImage = ReturnType<typeof useExternalImage>;
