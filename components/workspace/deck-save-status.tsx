import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { StatusChip } from "@/components/ui/status-chip";
import type { useDeckEditor } from "./use-deck-editor";

type Editor = ReturnType<typeof useDeckEditor>;

export function DeckSaveStatus({
  editor: { saving, conflictRevision, saveError, isDirty },
}: {
  editor: Pick<Editor, "saving" | "conflictRevision" | "saveError" | "isDirty">;
}) {
  return saving ? (
    <span className="flex items-center gap-1.5 text-xs text-slate-600">
      <Spinner className="h-3.5 w-3.5" />
      Saving…
    </span>
  ) : conflictRevision !== null ? (
    <StatusChip tone="error">Not saved</StatusChip>
  ) : saveError ? (
    <StatusChip tone="error">Autosave failed</StatusChip>
  ) : isDirty ? (
    <StatusChip tone="neutral">Unsaved changes</StatusChip>
  ) : (
    <StatusChip tone="success">Saved</StatusChip>
  );
}

export function DeckSaveAlerts({
  editor: {
    conflictRevision,
    saveError,
    reloading,
    reloadDeck,
    keepLocalDeck,
    saveCurrentDeck,
  },
}: {
  editor: Pick<
    Editor,
    | "conflictRevision"
    | "saveError"
    | "reloading"
    | "reloadDeck"
    | "keepLocalDeck"
    | "saveCurrentDeck"
  >;
}) {
  return conflictRevision !== null || saveError ? (
    <div className="space-y-2 border-b border-slate-200 bg-white px-4 py-2">
      {conflictRevision !== null ? (
        <Alert
          tone="warning"
          action={
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              <button
                type="button"
                onClick={() => void reloadDeck()}
                disabled={reloading}
                className="font-medium underline underline-offset-4 disabled:opacity-60"
              >
                Reload the other version
              </button>
              <button
                type="button"
                onClick={keepLocalDeck}
                disabled={reloading}
                className="font-medium underline underline-offset-4 disabled:opacity-60"
              >
                Keep mine
              </button>
            </span>
          }
        >
          This deck was changed in another tab or window, so your latest
          edits are not saved. Reloading discards them; keeping yours
          replaces the other changes.
        </Alert>
      ) : null}
  
      {saveError && (
        <Alert
          tone="error"
          action={
            <button
              type="button"
              onClick={() => void saveCurrentDeck()}
              className="font-medium underline underline-offset-4"
            >
              Retry save
            </button>
          }
        >
          {saveError}
        </Alert>
      )}
    </div>
  ) : null;
}
