"use client";

import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import type { Slide } from "@/lib/validation/slide-schema";
import { LAYOUT_LABELS } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";
import { MermaidRenderer } from "./mermaid-renderer";
import { HEADER, inchesToCqw } from "@/lib/design/slide-geometry";
import {
  resolveSlideVisual,
  type SlideVisual,
} from "@/lib/visuals/resolve-slide-visual";

/** An image the teacher just chose, shown before the upload finishes. */
export interface PendingSlideImage {
  objectUrl: string;
  uploading: boolean;
}

/** When set, the title and main bullet list can be edited directly on the slide. */
export interface SlideCanvasEditing {
  onTitleChange: (title: string) => void;
  onBulletsChange: (bullets: string[]) => void;
}

interface SlidePreviewProps {
  slide: Slide;
  theme: SlideTheme;
  pendingImage?: PendingSlideImage | null;
  editing?: SlideCanvasEditing;
}

/**
 * Plain-text editable span. It commits on blur only, so typing never
 * re-renders the slide and the caret stays put. Enter commits instead of
 * inserting a line break, and pasted text is stripped of formatting.
 */
function InlineTextInner({
  value,
  onCommit,
  allowEmpty = false,
  label,
}: {
  value: string;
  onCommit: (value: string) => void;
  allowEmpty?: boolean;
  label: string;
}) {
  return (
    <span
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={label}
      spellCheck
      className="break-words rounded-sm outline-none ring-offset-0 hover:bg-black/5 focus:ring-2 focus:ring-blue-500/60"
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      onPaste={(event) => {
        event.preventDefault();
        const text = event.clipboardData.getData("text/plain").replace(/\s+/g, " ");
        document.execCommand("insertText", false, text);
      }}
      onBlur={(event) => {
        const next = (event.currentTarget.textContent ?? "").replace(/\s+/g, " ").trim();
        if (next === value) return;
        if (!next && !allowEmpty) {
          event.currentTarget.textContent = value;
          return;
        }
        onCommit(next);
      }}
    >
      {value}
    </span>
  );
}

/** Short stable hash so a changed diagram always remounts its renderer. */
function hashText(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

const SIDE_VISUAL_LAYOUTS = new Set<Slide["layout"]>([
  "Definition",
  "Summary",
  "ExamQA",
  "WorkedExample",
  "TwoColumn",
  "Title",
]);

/**
 * Stock photo CDNs (notably Pixabay) expire their direct image URLs. Show a
 * readable placeholder instead of a broken image icon when that happens.
 */
export function PreviewImage({
  src,
  alt,
  theme,
  onReplace,
}: {
  src: string;
  alt: string;
  theme: SlideTheme;
  /** Opens the image picker from the placeholder. */
  onReplace?: () => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === src;

  if (failed) {
    return (
      <div
        className="flex h-full w-full flex-col items-center justify-center gap-[1cqw] rounded-[0.8cqw] px-[2cqw] text-center"
        style={{ backgroundColor: theme.surface, color: theme.muted }}
      >
        <span style={{ fontSize: "1.5cqw", fontWeight: 600 }}>
          Image unavailable
        </span>
        {onReplace ? (
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onReplace}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Replace image
          </button>
        ) : null}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={getDisplayImageUrl(src)}
      alt={alt}
      className="h-full w-full rounded-[0.8cqw] object-contain"
      style={{ backgroundColor: theme.surface }}
      onError={() => setFailedSrc(src)}
    />
  );
}

/** Remounts when the stored value changes so the DOM never drifts from state. */
export function InlineText(props: Parameters<typeof InlineTextInner>[0]) {
  return <InlineTextInner key={props.value} {...props} />;
}

/**
 * 16:9 rendering of the current slide. Sizes use container query units so the
 * same markup stays proportional from the editor pane to a full projector
 * preview. It updates on every edit; pass `editing` for direct canvas editing.
 */
export function SlidePreview({
  slide,
  theme,
  pendingImage,
  editing,
}: SlidePreviewProps) {
  const bullets = slide.bullets.filter((point) => point.trim());
  const titleIsTitle = slide.layout === "Title";
  const titleLength = slide.title.trim().length;
  const titleScale = titleLength > 70 ? 0.72 : titleLength > 45 ? 0.85 : 1;
  const titleSize = `${(titleIsTitle ? 6.2 : 4.3) * titleScale}cqw`;
  const bulletSize = bullets.length > 5 ? "1.55cqw" : "1.75cqw";
  const visual: SlideVisual = pendingImage
    ? {
        kind: "image",
        source: { type: "remote", url: pendingImage.objectUrl },
        alt: slide.title,
      }
    : resolveSlideVisual(slide);

  const bodyText: CSSProperties = {
    fontFamily: theme.bodyFont,
    color: theme.text,
  };

  const surfacePanel: CSSProperties = {
    backgroundColor: theme.surface,
    borderRadius: "0.8cqw",
    padding: "1.6cqw 1.8cqw",
    ...bodyText,
  };

  const bulletList = (items: string[], size = bulletSize): ReactNode => (
    <ul className="space-y-[1.15cqw]">
      {items.map((point, index) => (
        <li
          key={`${slide.id}-bullet-${index}`}
          className="flex items-start"
          style={{ gap: "1.15cqw", fontSize: size, lineHeight: 1.38 }}
        >
          <span
            aria-hidden="true"
            className="shrink-0"
            style={{
              width: "0.75cqw",
              height: "0.75cqw",
              marginTop: "0.58cqw",
              borderRadius: "9999px",
              backgroundColor: theme.accent,
            }}
          />
          {editing && items === bullets ? (
            <InlineText
              value={point}
              label={`Bullet ${index + 1}`}
              allowEmpty
              onCommit={(text) =>
                editing.onBulletsChange(
                  bullets
                    .map((bullet, bulletIndex) =>
                      bulletIndex === index ? text : bullet,
                    )
                    .filter((bullet) => bullet.trim()),
                )
              }
            />
          ) : (
            <span className="break-words">{point}</span>
          )}
        </li>
      ))}
    </ul>
  );

  const agendaList = (items: string[]): ReactNode => (
    <ol className="space-y-[1.35cqw]">
      {items.map((point, index) => (
        <li
          key={`${slide.id}-agenda-${index}`}
          className="flex items-start"
          style={{ gap: "1.4cqw", fontSize: "1.9cqw", lineHeight: 1.35 }}
        >
          <span
            className="shrink-0 font-semibold tabular-nums"
            style={{
              color: theme.accent,
              fontFamily: theme.headingFont,
              minWidth: "2.6cqw",
            }}
          >
            {String(index + 1).padStart(2, "0")}
          </span>
          <span>{point}</span>
        </li>
      ))}
    </ol>
  );

  const subtitleBlock = (text: string): ReactNode => (
    <p style={{ ...surfacePanel, fontSize: "1.95cqw", lineHeight: 1.4 }}>
      {text}
    </p>
  );

  const imageSrc =
    visual.kind === "image"
      ? visual.source.type === "stored"
        ? visual.source.displayUrl
        : visual.source.url
      : undefined;

  const visualPanel = (): ReactNode => (
    <div
      className="relative flex h-full min-h-0 w-full items-center justify-center overflow-hidden"
      style={{ backgroundColor: theme.surface, borderRadius: "0.8cqw" }}
    >
      {visual.kind === "diagram" ? (
        <MermaidRenderer
          key={`${slide.id}:${hashText(visual.source.code)}`}
          code={visual.source.code}
          type={slide.mermaidType ?? "flowchart"}
          variant="slide"
          maxHeight={290}
          className="w-full"
        />
      ) : visual.kind === "image" ? (
        imageSrc ? (
          <PreviewImage src={imageSrc} alt={visual.alt} theme={theme} />
        ) : (
          <p
            className="px-[2cqw] text-center italic"
            style={{ fontSize: "1.4cqw", color: theme.muted }}
          >
            Image could not be loaded. Re-upload it or choose another.
          </p>
        )
      ) : (
        <p
          className="px-[2cqw] text-center italic"
          style={{ fontSize: "1.4cqw", color: theme.muted }}
        >
          {slide.suggestedVisual ?? "Diagram area"}
        </p>
      )}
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

  const tableBlock = (): ReactNode => {
    if (!slide.table) return bulletList(bullets);
    const { headers, rows } = slide.table;

    return (
      <table
        className="w-full border-collapse"
        style={{ fontSize: "1.5cqw", lineHeight: 1.3 }}
      >
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th
                key={`${slide.id}-head-${index}`}
                className="break-words px-[1.2cqw] py-[0.9cqw] text-left font-semibold"
                style={{
                  backgroundColor: theme.primary,
                  color: theme.background,
                  fontFamily: theme.headingFont,
                }}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(rows ?? []).map((row, rowIndex) => (
            <tr key={`${slide.id}-row-${rowIndex}`}>
              {headers.map((_, cellIndex) => (
                <td
                  key={`${slide.id}-cell-${rowIndex}-${cellIndex}`}
                  className="break-words px-[1.2cqw] py-[0.8cqw] align-top"
                  style={{
                    borderBottom: `0.1cqw solid ${theme.surface}`,
                    color: theme.text,
                  }}
                >
                  {row[cellIndex] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  const content = (): ReactNode => {
    switch (slide.layout) {
      case "Title":
        return (
          <div className="flex flex-1 flex-col justify-center">
            {slide.subtitle ? (
              <p
                style={{
                  fontSize: "2.2cqw",
                  color: theme.muted,
                  marginTop: "1.6cqw",
                  maxWidth: "70%",
                  lineHeight: 1.4,
                }}
              >
                {slide.subtitle}
              </p>
            ) : null}
          </div>
        );

      case "Agenda":
        return <div className="flex-1 pt-[1cqw]">{agendaList(bullets)}</div>;

      case "ConceptDiagram":
        return (
          <div
            className="grid min-h-0 flex-1 grid-cols-2"
            style={{ gap: "2.4cqw" }}
          >
            <div className="flex min-h-0 flex-col" style={{ gap: "1.6cqw" }}>
              {slide.subtitle ? subtitleBlock(slide.subtitle) : null}
              <div className="min-h-0">{bulletList(bullets)}</div>
            </div>
            {visualPanel()}
          </div>
        );

      case "WorkedExample":
        return (
          <div
            className="flex min-h-0 flex-1 flex-col"
            style={{ gap: "1.6cqw" }}
          >
            {slide.subtitle ? subtitleBlock(slide.subtitle) : null}
            {slide.equation ? (
              <p
                className="rounded-[0.6cqw] px-[1.6cqw] py-[1.1cqw]"
                style={{
                  backgroundColor: theme.surface,
                  color: theme.primary,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: "2.2cqw",
                }}
              >
                {slide.equation}
              </p>
            ) : null}
            <div className="min-h-0">{bulletList(bullets)}</div>
          </div>
        );

      case "ComparisonTable":
        return <div className="min-h-0 flex-1">{tableBlock()}</div>;

      case "TwoColumn": {
        const left = slide.leftColumn?.filter((item) => item.trim()) ?? [];
        const right = slide.rightColumn?.filter((item) => item.trim()) ?? [];
        const half = Math.ceil(bullets.length / 2);
        const leftItems = left.length > 0 ? left : bullets.slice(0, half);
        const rightItems = right.length > 0 ? right : bullets.slice(half);

        return (
          <div
            className="grid min-h-0 flex-1 grid-cols-2"
            style={{ gap: "2.4cqw" }}
          >
            <div style={surfacePanel}>{bulletList(leftItems, "1.6cqw")}</div>
            <div style={surfacePanel}>{bulletList(rightItems, "1.6cqw")}</div>
          </div>
        );
      }

      case "ExamQA":
        return (
          <div
            className="flex min-h-0 flex-1 flex-col"
            style={{ gap: "1.6cqw" }}
          >
            {slide.subtitle ? subtitleBlock(slide.subtitle) : null}
            <div
              className="min-h-0 overflow-hidden rounded-[0.8cqw] px-[1.8cqw] py-[1.4cqw]"
              style={{ border: `0.12cqw solid ${theme.surface}` }}
            >
              {bulletList(bullets, "1.65cqw")}
            </div>
          </div>
        );

      default:
        return (
          <div
            className="flex min-h-0 flex-1 flex-col"
            style={{ gap: "1.6cqw" }}
          >
            {slide.subtitle ? subtitleBlock(slide.subtitle) : null}
            <div className="min-h-0">{bulletList(bullets)}</div>
          </div>
        );
    }
  };

  // Layouts without their own visual pane get the resolved visual beside the
  // text, mirroring where the .pptx export places it.
  const showSideVisual =
    visual.kind !== "none" && SIDE_VISUAL_LAYOUTS.has(slide.layout);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-100 p-3">
      <div
        data-slide-id={slide.id}
        data-slide-theme="light"
        className="slide-theme-isolated relative mx-auto w-full overflow-hidden rounded-md border border-slate-200 shadow-sm"
        style={{
          aspectRatio: "16 / 9",
          backgroundColor: theme.background,
          containerType: "inline-size",
          ...bodyText,
        }}
      >
        {theme.headerStyle === "bar" ? (
          <>
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 z-10"
              style={{ height: `${inchesToCqw(HEADER.barHeight)}cqw`, backgroundColor: theme.primary }}
            />
            <div
              aria-hidden="true"
              className="absolute inset-x-0 z-10"
              style={{
                top: `${inchesToCqw(HEADER.barHeight)}cqw`,
                height: `${inchesToCqw(HEADER.accentHeight)}cqw`,
                backgroundColor: theme.accent,
              }}
            />
          </>
        ) : null}

        {theme.headerStyle === "side" ? (
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-0 z-10"
            style={{ width: `${inchesToCqw(HEADER.sideWidth)}cqw`, backgroundColor: theme.primary }}
          />
        ) : null}

        <div
          className="relative flex h-full flex-col"
          style={{ padding: "3.6cqw 4.4cqw 2.4cqw" }}
        >
          <header className="shrink-0">
            <p
              style={{
                fontSize: "1.05cqw",
                letterSpacing: "0.14em",
                color: theme.muted,
                fontWeight: 600,
              }}
            >
              Slide {slide.order + 1} · {LAYOUT_LABELS[slide.layout]}
            </p>
            <h3
              className="break-words"
              style={{
                marginTop: "0.9cqw",
                fontFamily: theme.headingFont,
                fontSize: titleSize,
                lineHeight: 1.12,
                color: theme.primary,
                fontWeight: titleIsTitle ? 700 : 600,
                letterSpacing: titleIsTitle ? "0.01em" : 0,
              }}
            >
              {editing ? (
                <InlineText
                  value={slide.title}
                  label="Slide title"
                  onCommit={editing.onTitleChange}
                />
              ) : (
                slide.title.trim() || "Untitled slide"
              )}
            </h3>
            {theme.headerStyle === "rule" ? (
              <div
                aria-hidden="true"
                style={{
                  marginTop: "1.1cqw",
                  height: "0.25cqw",
                  width: `${HEADER.ruleWidthShare * 100}%`,
                  backgroundColor: theme.accent,
                }}
              />
            ) : null}
          </header>

          <div
            className="mt-[2cqw] flex min-h-0 flex-1 flex-col"
            style={{ gap: "1.6cqw" }}
          >
            {showSideVisual ? (
              <div
                className="grid min-h-0 flex-1"
                style={{ gridTemplateColumns: "1.4fr 1fr", gap: "2.4cqw" }}
              >
                <div className="min-h-0">{content()}</div>
                {visualPanel()}
              </div>
            ) : (
              content()
            )}
          </div>

          <footer
            className="mt-[1cqw] flex shrink-0 items-center justify-between"
            style={{ fontSize: "1cqw", color: theme.muted }}
          >
            <span>
              {slide.citations.length > 0
                ? `${slide.citations.length} source ${
                    slide.citations.length === 1 ? "citation" : "citations"
                  }`
                : ""}
            </span>
            <span>{slide.order + 1}</span>
          </footer>
        </div>
      </div>

      {slide.speakerNotes && (
        <div className="mt-3 rounded-md border border-slate-200 bg-white px-4 py-3">
          <p className="text-xs font-medium text-slate-600">
            Speaker notes
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
            {slide.speakerNotes}
          </p>
        </div>
      )}
    </div>
  );
}
