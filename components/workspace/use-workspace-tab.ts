"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CenterTab } from "./workspace-data";

/** The open center tab, kept in the URL so it survives a reload. */
export function useWorkspaceTab(projectId: string) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<CenterTab>("intake");

  // Parse tab from URL on mount
  useEffect(() => {
    const raw = searchParams.get("tab");
    // "editor" was the old separate editor tab; it is now part of Slides.
    const tab = (raw === "editor" ? "slides" : raw) as CenterTab | null;
    if (tab && ["intake", "outline", "slides"].includes(tab)) {
      // Defer to next tick to avoid synchronous setState in effect
      setTimeout(() => setActiveTab(tab), 0);
    }
  }, [searchParams]);

  const handleTabChange = (tab: CenterTab) => {
    setActiveTab(tab);
    const params = new URLSearchParams(searchParams);
    params.set("tab", tab);
    router.replace(`/projects/${projectId}?${params.toString()}`);
  };

  return { activeTab, handleTabChange };
}
