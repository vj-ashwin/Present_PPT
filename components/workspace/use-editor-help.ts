"use client";

import { useCallback, useState } from "react";

const HELP_SEEN_KEY = "present_ppt_editor_help_seen";

/** Editing instructions, shown until the first edit in this browser. */
export function useEditorHelp(): [boolean, () => void] {
  const [visible, setVisible] = useState(() => {
    try {
      return (
        typeof window !== "undefined" &&
        localStorage.getItem(HELP_SEEN_KEY) !== "1"
      );
    } catch {
      return true;
    }
  });
  const dismiss = useCallback(() => {
    setVisible(false);
    try {
      localStorage.setItem(HELP_SEEN_KEY, "1");
    } catch {
      // Without storage the hint simply returns on the next visit.
    }
  }, []);
  return [visible, dismiss];
}
