"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { MermaidRenderer } from "./mermaid-renderer";
import { InlineText, PreviewImage, type PendingSlideImage } from "./slide-preview";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import {
  addTableColumn,
  addTableRow,
  removeTableColumn,
  removeTableRow,
  setTableCell,
  setTableHeader,
} from "@/lib/slides/table-edit";
import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";
import {
  boxesForSlide,
  canDeleteBox,
  canMoveBoxToSlide,
  clampRect,
  updateBox,
} from "@/lib/slides/boxes";
import type { Slide, SlideBox } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type DragMode = "move" | Handle;

const HANDLES: Array<{ id: Handle; style: CSSProperties; cursor: string }> = [
  { id: "nw", style: { left: -5, top: -5 }, cursor: "nwse-resize" },
  { id: "n", style: { left: "50%", top: -5, marginLeft: -5 }, cursor: "ns-resize" },
  { id: "ne", style: { right: -5, top: -5 }, cursor: "nesw-resize" },
  { id: "e", style: { right: -5, top: "50%", marginTop: -5 }, cursor: "ew-resize" },
  { id: "se", style: { right: -5, bottom: -5 }, cursor: "nwse-resize" },
  { id: "s", style: { left: "50%", bottom: -5, marginLeft: -5 }, cursor: "ns-resize" },
  { id: "sw", style: { left: -5, bottom: -5 }, cursor: "nesw-resize" },
  { id: "w", style: { left: -5, top: "50%", marginTop: -5 }, cursor: "ew-resize" },
];

interface DragState {
  boxId: string;
  mode: DragMode;
  startX: number;
  startY: number;
  origin: Pick<SlideBox, "x" | "y" | "w" | "h">;
}

export interface SlideCanvasProps {
  slide: Slide;
  theme: SlideTheme;
  pendingImage?: PendingSlideImage | null;
  selectedBoxId: string | null;
  onSelectBox: (id: string | null) => void;
  onBoxesChange: (boxes: SlideBox[]) => void;
  onSlidePatch: (patch: Partial<Slide>) => void;
  onHoverSlide: (slideId: string | null) => void;
  onDropOnSlide: (boxId: string, slideId: string) => void;
  onDeleteBox: (boxId: string) => void;
}

function resizeRect(
  origin: DragState["origin"],
  mode: Handle,
  dx: number,
  dy: number,
): DragState["origin"] {
  let { x, y, w, h } = origin;
  if (mode.includes("e")) w = origin.w + dx;
  if (mode.includes("s")) h = origin.h + dy;
  if (mode.includes("w")) {
    x = origin.x + dx;
    w = origin.w - dx;
  }
  if (mode.includes("n")) {
    y = origin.y + dy;
    h = origin.h - dy;
  }
  return { x, y, w, h };
}

function dropTargetAt(clientX: number, clientY: number): string | null {
  const element = document.elementFromPoint(clientX, clientY);
  const target = element?.closest("[data-slide-drop]");
  return target?.getAttribute("data-slide-drop") ?? null;
}

/**
 * PowerPoint-style canvas: every box can be selected, dragged, resized, and
 * edited in place. Text and visual boxes can be dragged onto another slide in
 * the slide list. Geometry is stored as percentages of the 16:9 slide.
 */
export function SlideCanvas({
  slide,
  theme,
  pendingImage,
  selectedBoxId,
  onSelectBox,
  onBoxesChange,
  onSlidePatch,
  onHoverSlide,
  onDropOnSlide,
  onDeleteBox,
}: SlideCanvasProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [live, setLive] = useState<{ id: string; rect: DragState["origin"] } | null>(null);
  const boxes = boxesForSlide(slide);
  const visual = pendingImage
    ? ({
        kind: "image",
        source: { type: "remote", url: pendingImage.objectUrl },
        alt: slide.title,
      } as const)
    : resolveSlideVisual(slide);

  const boxesRef = useRef(boxes);
  useEffect(() => {
    boxesRef.current = boxes;
  });

  const finishDrag = useCallback(
    (event: PointerEvent, state: DragState, rect: DragState["origin"]) => {
      const moved =
        Math.abs(rect.x - state.origin.x) > 0.05 ||
        Math.abs(rect.y - state.origin.y) > 0.05 ||
        Math.abs(rect.w - state.origin.w) > 0.05 ||
        Math.abs(rect.h - state.origin.h) > 0.05;

      const targetSlide =
        state.mode === "move" ? dropTargetAt(event.clientX, event.clientY) : null;
      const box = boxesRef.current.find((candidate) => candidate.id === state.boxId);
      if (targetSlide && box && canMoveBoxToSlide(box.kind)) {
        onDropOnSlide(state.boxId, targetSlide);
        return;
      }
      if (moved) onBoxesChange(updateBox(boxesRef.current, state.boxId, rect));
    },
    [onBoxesChange, onDropOnSlide],
  );

  const startDrag = (
    event: ReactPointerEvent,
    box: SlideBox,
    mode: DragMode,
  ) => {
    const stage = stageRef.current;
    if (!stage || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectBox(box.id);

    const bounds = stage.getBoundingClientRect();
    const state: DragState = {
      boxId: box.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      origin: { x: box.x, y: box.y, w: box.w, h: box.h },
    };
    dragRef.current = state;
    let latest = state.origin;

    const onMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - state.startX) / bounds.width) * 100;
      const dy = ((moveEvent.clientY - state.startY) / bounds.height) * 100;
      latest = clampRect(
        mode === "move"
          ? { ...state.origin, x: state.origin.x + dx, y: state.origin.y + dy }
          : resizeRect(state.origin, mode, dx, dy),
      );
      setLive({ id: box.id, rect: latest });
      if (mode === "move") {
        const target = dropTargetAt(moveEvent.clientX, moveEvent.clientY);
        onHoverSlide(target && canMoveBoxToSlide(box.kind) ? target : null);
      }
    };

    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      dragRef.current = null;
      setLive(null);
      onHoverSlide(null);
      finishDrag(upEvent, state, latest);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.isContentEditable || !selectedBoxId) return;
    const box = boxes.find((candidate) => candidate.id === selectedBoxId);
    if (!box) return;

    if (event.key === "Delete" || event.key === "Backspace") {
      if (canDeleteBox(box.kind)) {
        event.preventDefault();
        onDeleteBox(box.id);
      }
      return;
    }

    const step = event.shiftKey ? 2 : 0.5;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[event.key];
    if (move) {
      event.preventDefault();
      onBoxesChange(updateBox(boxes, box.id, { ...box, x: box.x + move[0], y: box.y + move[1] }));
    }
  };

  const textStyle = (box: SlideBox, base: number): CSSProperties => {
    // Shrink long content to fit the box; the canvas is in cqw units.
    const items =
      box.kind === "body"
        ? slide.bullets
        : box.kind === "left"
          ? slide.leftColumn ?? []
          : box.kind === "right"
            ? slide.rightColumn ?? []
            : box.bullets ?? [];
    const chars = items.reduce((sum, item) => sum + item.length + 28, 0);
    const capacity = (box.w * 0.92 * box.h * 0.9) / 2.1;
    const scale = chars > capacity ? Math.max(0.55, Math.sqrt(capacity / chars)) : 1;
    return { fontSize: `${(base * scale).toFixed(2)}cqw`, lineHeight: 1.35 };
  };

  const bulletRows = (
    items: string[],
    commit: (next: string[]) => void,
    base: number,
    box: SlideBox,
    label: string,
  ): ReactNode => (
    <ul className="space-y-[0.9cqw]" style={textStyle(box, base)}>
      {items.map((point, index) => (
        <li key={`${box.id}-${index}`} className="flex items-start" style={{ gap: "1cqw" }}>
          <span
            aria-hidden="true"
            className="shrink-0"
            style={{
              width: "0.7cqw",
              height: "0.7cqw",
              marginTop: "0.6em",
              borderRadius: 9999,
              backgroundColor: theme.accent,
            }}
          />
          <InlineText
            value={point}
            label={`${label} ${index + 1}`}
            allowEmpty
            onCommit={(text) =>
              commit(
                items
                  .map((item, itemIndex) => (itemIndex === index ? text : item))
                  .filter((item) => item.trim()),
              )
            }
          />
        </li>
      ))}
      {selectedBoxId === box.id && items.length < 7 ? (
        <li>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => commit([...items, "New point"])}
            className="rounded px-[0.8cqw] py-[0.2cqw] text-blue-700 hover:bg-blue-50"
            style={{ fontSize: "1.2cqw" }}
          >
            + Add point
          </button>
        </li>
      ) : null}
    </ul>
  );

  const renderBox = (box: SlideBox): ReactNode => {
    switch (box.kind) {
      case "title": {
        const length = slide.title.trim().length;
        const scale = length > 70 ? 0.7 : length > 45 ? 0.85 : 1;
        const size = Math.min(6.2, Math.max(2.4, box.h * 0.33)) * scale;
        return (
          <h3
            className="flex h-full items-center"
            style={{
              fontFamily: theme.headingFont,
              color: theme.primary,
              fontSize: `${size.toFixed(2)}cqw`,
              fontWeight: 700,
              lineHeight: 1.12,
            }}
          >
            <InlineText
              value={slide.title}
              label="Slide title"
              onCommit={(title) => onSlidePatch({ title })}
            />
          </h3>
        );
      }
      case "body":
        return bulletRows(
          slide.bullets,
          (bullets) => onSlidePatch({ bullets }),
          1.75,
          box,
          "Bullet",
        );
      case "left":
        return bulletRows(
          slide.leftColumn ?? [],
          (leftColumn) => onSlidePatch({ leftColumn }),
          1.6,
          box,
          "Left bullet",
        );
      case "right":
        return bulletRows(
          slide.rightColumn ?? [],
          (rightColumn) => onSlidePatch({ rightColumn }),
          1.6,
          box,
          "Right bullet",
        );
      case "text":
        return bulletRows(
          box.bullets ?? [],
          (bullets) =>
            onBoxesChange(
              boxes.map((candidate) =>
                candidate.id === box.id ? { ...candidate, bullets } : candidate,
              ),
            ),
          1.75,
          box,
          "Text",
        );
      case "equation":
        return (
          <p
            className="flex h-full items-center justify-center text-center font-semibold"
            style={{ fontFamily: "Consolas, monospace", color: theme.primary, fontSize: "2cqw" }}
          >
            <InlineText
              value={slide.equation ?? ""}
              label="Equation"
              allowEmpty
              onCommit={(equation) => onSlidePatch({ equation: equation || undefined })}
            />
          </p>
        );
      case "table": {
        const tableData = slide.table;
        if (!tableData) return null;
        const { headers, rows = [] } = tableData;
        return (
          <table className="w-full border-collapse" style={{ fontSize: "1.4cqw", lineHeight: 1.3 }}>
            <thead>
              <tr>
                {headers.map((header, index) => (
                  <th
                    key={`h-${index}`}
                    className="px-[1cqw] py-[0.7cqw] text-left font-semibold"
                    style={{ backgroundColor: theme.primary, color: theme.background }}
                  >
                    <InlineText
                      value={header}
                      label={`Column ${index + 1} heading`}
                      onCommit={(value) =>
                        onSlidePatch({ table: setTableHeader(tableData, index, value) })
                      }
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={`r-${rowIndex}`}>
                  {headers.map((_, cellIndex) => (
                    <td
                      key={`c-${cellIndex}`}
                      className="px-[1cqw] py-[0.6cqw] align-top"
                      style={{ borderBottom: `0.1cqw solid ${theme.surface}` }}
                    >
                      <InlineText
                        value={row[cellIndex] ?? ""}
                        label={`Row ${rowIndex + 1}, ${headers[cellIndex] ?? `column ${cellIndex + 1}`}`}
                        allowEmpty
                        onCommit={(value) =>
                          onSlidePatch({
                            table: setTableCell(tableData, rowIndex, cellIndex, value),
                          })
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
      }
      case "visual":
        return (
          <div
            className="relative flex h-full w-full items-center justify-center overflow-hidden"
            style={{ backgroundColor: theme.surface, borderRadius: "0.8cqw" }}
          >
            {visual.kind === "diagram" ? (
              <MermaidRenderer
                key={`${slide.id}:${visual.source.code.length}:${visual.source.code.slice(0, 40)}`}
                code={visual.source.code}
                type={slide.mermaidType ?? "flowchart"}
                variant="slide"
                maxHeight={290}
                className="w-full"
              />
            ) : visual.kind === "image" ? (
              (() => {
                const src =
                  visual.source.type === "stored"
                    ? visual.source.displayUrl
                    : visual.source.url;
                return src ? (
                  <PreviewImage src={getDisplayImageUrl(src)} alt={visual.alt} theme={theme} />
                ) : (
                  <p className="px-[2cqw] text-center italic" style={{ fontSize: "1.4cqw", color: theme.muted }}>
                    Image could not be loaded.
                  </p>
                );
              })()
            ) : null}
            {pendingImage?.uploading ? (
              <span
                role="status"
                className="absolute right-[1cqw] top-[1cqw] rounded-[0.5cqw] bg-black/70 px-[1.2cqw] py-[0.5cqw] text-white"
                style={{ fontSize: "1.2cqw" }}
              >
                Uploading...
              </span>
            ) : null}
          </div>
        );
      default:
        return null;
    }
  };

  // Tables hold editable cells, so a click edits; they move by the Move grip.
  const isVisualBox = (box: SlideBox) => box.kind === "visual";

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-100 p-3">
      <div
        ref={stageRef}
        data-slide-id={slide.id}
        data-slide-theme="light"
        tabIndex={0}
        aria-label="Slide canvas"
        onKeyDown={handleKeyDown}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onSelectBox(null);
        }}
        className="slide-theme-isolated relative mx-auto w-full overflow-hidden rounded-md border border-slate-200 shadow-sm outline-none"
        style={{
          aspectRatio: "16 / 9",
          backgroundColor: theme.background,
          containerType: "inline-size",
          fontFamily: theme.bodyFont,
          color: theme.text,
        }}
      >
        {theme.headerStyle === "bar" ? (
          <>
            <div aria-hidden="true" className="absolute inset-x-0 top-0" style={{ height: "1.15cqw", backgroundColor: theme.primary }} />
            <div aria-hidden="true" className="absolute inset-x-0" style={{ top: "1.15cqw", height: "0.3cqw", backgroundColor: theme.accent }} />
          </>
        ) : null}
        {theme.headerStyle === "side" ? (
          <div aria-hidden="true" className="absolute inset-y-0 left-0" style={{ width: "1.1cqw", backgroundColor: theme.primary }} />
        ) : null}

        {boxes.map((box) => {
          const rect = live?.id === box.id ? live.rect : box;
          const selected = selectedBoxId === box.id;
          return (
            <div
              key={box.id}
              data-box-id={box.id}
              data-box-kind={box.kind}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                const direct = event.target === event.currentTarget;
                const onGrip = (event.target as HTMLElement).closest("[data-grip]");
                if (direct || onGrip || (isVisualBox(box) && !selected)) {
                  startDrag(event, box, "move");
                } else {
                  onSelectBox(box.id);
                }
              }}
              className="absolute"
              style={{
                left: `${rect.x}%`,
                top: `${rect.y}%`,
                width: `${rect.w}%`,
                height: `${rect.h}%`,
                padding: box.kind === "visual" ? 0 : "0.5cqw",
                zIndex: selected ? 20 : 1,
                cursor: live?.id === box.id ? "grabbing" : "default",
                outline: selected ? "0.15cqw solid #2563eb" : "none",
                overflow: box.kind === "visual" ? "hidden" : "visible",
              }}
            >
              <div className="h-full w-full overflow-hidden">{renderBox(box)}</div>

              {selected ? (
                <>
                  <span
                    data-grip
                    onPointerDown={(event) => startDrag(event, box, "move")}
                    className="absolute -top-[2.6cqw] left-0 flex cursor-grab items-center rounded-t bg-blue-600 px-[0.8cqw] text-white"
                    style={{ fontSize: "1.1cqw", height: "2.6cqw" }}
                    title="Drag to move"
                  >
                    Move
                    {canMoveBoxToSlide(box.kind) ? " · drop on a slide to send" : ""}
                  </span>
                  {canDeleteBox(box.kind) ? (
                    <button
                      type="button"
                      aria-label="Delete box"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => onDeleteBox(box.id)}
                      className="absolute -top-[2.6cqw] right-0 rounded-t bg-red-600 px-[0.8cqw] text-white"
                      style={{ fontSize: "1.1cqw", height: "2.6cqw" }}
                    >
                      Delete
                    </button>
                  ) : null}
                  {box.kind === "table" && slide.table ? (
                    (() => {
                      const tableData = slide.table;
                      return (
                    <div
                      onPointerDown={(event) => event.stopPropagation()}
                      className="absolute left-0 flex gap-[0.5cqw]"
                      style={{ top: "calc(100% + 0.6cqw)", fontSize: "1.1cqw" }}
                    >
                      {(
                        [
                          ["+ Row", addTableRow],
                          ["- Row", removeTableRow],
                          ["+ Column", addTableColumn],
                          ["- Column", removeTableColumn],
                        ] as const
                      ).map(([label, apply]) => (
                        <button
                          key={label}
                          type="button"
                          onClick={() => onSlidePatch({ table: apply(tableData) })}
                          className="rounded border border-slate-300 bg-white px-[0.8cqw] py-[0.3cqw] text-slate-700 hover:bg-slate-100"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                      );
                    })()
                  ) : null}
                  {HANDLES.map((handle) => (
                    <span
                      key={handle.id}
                      role="presentation"
                      data-handle={handle.id}
                      onPointerDown={(event) => startDrag(event, box, handle.id)}
                      className="absolute h-[10px] w-[10px] rounded-sm border border-blue-600 bg-white"
                      style={{ ...handle.style, cursor: handle.cursor }}
                    />
                  ))}
                </>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
