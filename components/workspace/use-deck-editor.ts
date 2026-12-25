"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { isEditableTarget } from "@/lib/images/client-image";
import {
  restoreEditableFields,
  type DeckHistory,
  pushHistory,
  takeUndo,
  takeRedo,
  emptyHistory,
} from "@/lib/slides/deck-history";
import type { DeckWithMeta, Slide } from "@/lib/validation/slide-schema";
import {
  deckEditSignature,
  deckKey,
  type SavedSnapshot,
} from "./deck-signature";
import type { RunDeckChange } from "./use-slide-image";
import { useStoreRemoteImages } from "./use-store-remote-images";

const AUTOSAVE_DELAY_MS = 900;

interface DeckEditorOptions {
  projectId: string;
  deck: DeckWithMeta | null;
  active: boolean;
  onDeckChange: (deck: DeckWithMeta | null) => void;
  /** Loads the stored deck again after another tab changed it. */
  onReloadDeck: () => Promise<void>;
  onEdit: () => void;
}

/** Local deck edits with undo, autosave, and conflict handling between tabs. */
export function useDeckEditor({
  projectId,
  deck,
  active,
  onDeckChange,
  onReloadDeck,
  onEdit,
}: DeckEditorOptions) {
  const router = useRouter();

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<SavedSnapshot>(() => ({
    versionId: deck?.versionId ?? null,
    signature: deckEditSignature(deck),
  }));
  const savedRef = useRef(savedSnapshot);

  const latestDeckRef = useRef<DeckWithMeta | null>(deck);
  const historyRef = useRef<DeckHistory>(emptyHistory());
  const [historySize, setHistorySize] = useState({ undo: 0, redo: 0 });
  useEffect(() => {
    latestDeckRef.current = deck;
  }, [deck]);

  const markSaved = useCallback((next: DeckWithMeta) => {
    const snapshot: SavedSnapshot = {
      versionId: next.versionId,
      signature: deckEditSignature(next),
    };
    savedRef.current = snapshot;
    setSavedSnapshot(snapshot);
  }, []);

  // The stored revision this tab last saw. Local edits keep the revision the
  // deck was loaded with, so a different one means the deck was loaded again.
  const revisionRef = useRef(deck?.revision ?? 0);
  const loadedKeyRef = useRef(deckKey(deck));
  const [conflictRevision, setConflictRevision] = useState<number | null>(null);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    if (!deck || loadedKeyRef.current === deckKey(deck)) return;
    loadedKeyRef.current = deckKey(deck);
    revisionRef.current = deck.revision ?? 0;
    markSaved(deck);
  }, [deck, markSaved]);

  // Skipping a revision means another tab saved in between. Keeping the old
  // number lets the next save report that conflict.
  const adoptRevision = useCallback((revision: number | undefined) => {
    if (revision === revisionRef.current + 1) revisionRef.current = revision;
  }, []);

  const syncHistorySize = useCallback(() => {
    setHistorySize({
      undo: historyRef.current.past.length,
      redo: historyRef.current.future.length,
    });
  }, []);

  const updateSlide = useCallback(
    (slideId: string, patch: Partial<Slide>) => {
      const current = latestDeckRef.current;
      if (!current) return;

      onEdit();
      historyRef.current = pushHistory(historyRef.current, current, slideId);
      syncHistorySize();

      const next: DeckWithMeta = {
        ...current,
        versionId: current.versionId,
        createdAt: current.createdAt,
        generationProvider: current.generationProvider,
        generationModel: current.generationModel,
        slideCount: current.slides.length,
        slides: current.slides.map((slide) =>
          slide.id === slideId ? { ...slide, ...patch } : slide,
        ),
      };

      latestDeckRef.current = next;
      onDeckChange(next);
    },
    [onEdit, onDeckChange, syncHistorySize],
  );

  // The server already holds this change, so it is neither an edit to undo nor
  // something to save again.
  const applyStoredImage = useCallback(
    (slideId: string, storedImage: Slide["storedImage"]) => {
      const current = latestDeckRef.current;
      if (!current) return;
      const wasSaved = savedRef.current.signature === deckEditSignature(current);
      const next: DeckWithMeta = {
        ...current,
        slides: current.slides.map((slide) =>
          slide.id === slideId
            ? {
                ...slide,
                storedImage,
                image: undefined,
                visualPreference: "image",
                visual: { activeMode: "image" },
              }
            : slide,
        ),
      };
      latestDeckRef.current = next;
      onDeckChange(next);
      if (wasSaved) markSaved(next);
    },
    [markSaved, onDeckChange],
  );

  const applyHistoryStep = useCallback(
    (direction: "undo" | "redo") => {
      const current = latestDeckRef.current;
      if (!current) return;
      const step =
        direction === "undo"
          ? takeUndo(historyRef.current, current)
          : takeRedo(historyRef.current, current);
      if (!step) return;

      historyRef.current = step.history;
      // Images are owned by the server, so undo never rewinds an upload.
      const next = restoreEditableFields(step.deck, current);
      latestDeckRef.current = next;
      onDeckChange(next);
      syncHistorySize();
    },
    [onDeckChange, syncHistorySize],
  );

  // A different deck version (regeneration, history restore) starts fresh.
  const loadedDeckKey = deckKey(deck);
  useEffect(() => {
    historyRef.current = emptyHistory();
    syncHistorySize();
  }, [loadedDeckKey, syncHistorySize]);

  const performSave = useCallback(async (): Promise<boolean> => {
    const current = latestDeckRef.current;
    if (!current) return true;

    const signature = deckEditSignature(current);
    if (savedRef.current.versionId === current.versionId && savedRef.current.signature === signature) {
      setSaveError(null);
      return true;
    }

    if (current.slides.some((slide) => !slide.title.trim())) {
      setSaveError("Every slide needs a title before it can be saved.");
      return false;
    }

    setSaving(true);
    setSaveError(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/slides`, {
        method: "PUT",
        body: JSON.stringify({
          action: "save-edits",
          revision: revisionRef.current,
          deck: current,
        }),
      });
      const body = (await response.json()) as { revision?: number };

      adoptRevision(body.revision);
      setConflictRevision(null);
      markSaved(current);
      return true;
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/signin");
        return false;
      }
      if (error instanceof ApiClientError && error.code === "DECK_CONFLICT") {
        const stored = (error.body as { revision?: unknown }).revision;
        setConflictRevision(typeof stored === "number" ? stored : 0);
        return false;
      }
      setSaveError(error instanceof Error ? error.message : "Autosave failed. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [adoptRevision, markSaved, projectId, router]);

  // Every request that changes the stored deck waits its turn here, so each one
  // sees the revision left by the one before.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = queueRef.current.then(task, task);
    queueRef.current = run.catch(() => undefined);
    return run;
  }, []);
  const saveCurrentDeck = useCallback(
    () => enqueue(performSave),
    [enqueue, performSave],
  );
  const runDeckChange: RunDeckChange = useCallback(
    <T extends { revision?: number }>(request: () => Promise<Response>) =>
      enqueue(async () => {
        const body = (await (await request()).json()) as T;
        adoptRevision(body.revision);
        return body;
      }),
    [adoptRevision, enqueue],
  );

  const reloadDeck = async () => {
    setReloading(true);
    setSaveError(null);
    try {
      await onReloadDeck();
      setConflictRevision(null);
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "The deck could not be reloaded.",
      );
    } finally {
      setReloading(false);
    }
  };

  const keepLocalDeck = () => {
    if (conflictRevision === null) return;
    revisionRef.current = conflictRevision;
    setConflictRevision(null);
    void saveCurrentDeck();
  };

  const currentSignature = deckEditSignature(deck);
  const isDirty =
    deck !== null &&
    savedSnapshot.versionId === deck.versionId &&
    currentSignature !== savedSnapshot.signature;

  useEffect(() => {
    if (!active || !deck || !isDirty || conflictRevision !== null) return;

    const timer = setTimeout(() => {
      void saveCurrentDeck();
    }, AUTOSAVE_DELAY_MS);

    return () => clearTimeout(timer);
  }, [active, conflictRevision, isDirty, deck, saveCurrentDeck]);

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  useStoreRemoteImages({
    projectId,
    deck,
    enabled: active && !isDirty && conflictRevision === null,
    latestDeckRef,
    runDeckChange,
    onStored: applyStoredImage,
  });

  const wasActiveRef = useRef(active);
  useEffect(() => {
    if (wasActiveRef.current && !active) {
      void saveCurrentDeck();
    }
    wasActiveRef.current = active;
  }, [active, saveCurrentDeck]);

  useEffect(() => {
    if (!active) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        applyHistoryStep("undo");
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        applyHistoryStep("redo");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, applyHistoryStep]);

  const applyRegeneratedSlide = (
    regeneratedSlide: Slide,
    storedSlides: Slide[],
  ) => {
    const latest = latestDeckRef.current;
    if (!latest) {
      throw new Error("The active deck is no longer available.");
    }

    const next: DeckWithMeta = {
      ...latest,
      versionId: latest.versionId,
      createdAt: latest.createdAt,
      generationProvider: latest.generationProvider,
      generationModel: latest.generationModel,
      slideCount: latest.slides.length,
      slides: latest.slides.map((slide) =>
        slide.id === regeneratedSlide.id ? regeneratedSlide : slide,
      ),
    };

    latestDeckRef.current = next;
    onDeckChange(next);
    // Edits made to other slides meanwhile are not stored yet, so compare
    // against what the server returned.
    markSaved({ ...latest, slides: storedSlides });
  };

  return {
    saving,
    saveError,
    conflictRevision,
    reloading,
    isDirty,
    historySize,
    updateSlide,
    applyHistoryStep,
    saveCurrentDeck,
    enqueue,
    runDeckChange,
    adoptRevision,
    applyRegeneratedSlide,
    reloadDeck,
    keepLocalDeck,
  };
}
