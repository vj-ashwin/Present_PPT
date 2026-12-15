"use client";

import { useEffect, useMemo, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import {
  fitMermaidSvg,
  prepareMermaidCode,
} from "@/lib/visuals/mermaid-svg";

interface MermaidRendererProps {
  code: string;
  type: string;
  caption?: string;
  className?: string;
  /** `card` is the editor view; `slide` fills a 16:9 content panel. */
  variant?: "card" | "slide";
  maxHeight?: number;
}

type RenderStatus = "loading" | "ready" | "error";

interface RenderResult {
  code: string;
  status: "ready" | "error";
  svg?: string;
  error?: string;
}

let mermaidPromise: Promise<typeof import("mermaid")> | null = null;
let renderSequence = 0;
let renderQueue: Promise<unknown> = Promise.resolve();

/**
 * Load mermaid once on the client and initialize it with a deterministic
 * theme. `startOnLoad` stays false because React drives every render.
 */
function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mermaidModule) => {
      mermaidModule.default.initialize({
        startOnLoad: false,
        securityLevel: "loose",
        // A neutral palette keeps diagrams visually subordinate to the deck's
        // theme; Mermaid's default palette is bright neon.
        theme: "neutral",
        // HTML labels use <foreignObject>, which taints the canvas when the
        // diagram is rasterized for PPTX export. SVG text labels stay crisp
        // and keep canvas.toDataURL() usable.
        htmlLabels: false,
        fontFamily:
          '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        // Wider wrapping keeps long labels such as "Re-contamination" on one
        // line instead of breaking mid-word.
        flowchart: {
          wrappingWidth: 260,
          nodeSpacing: 40,
          rankSpacing: 55,
        },
      });
      return mermaidModule;
    });
  }
  return mermaidPromise;
}

/**
 * Mermaid writes into a temporary DOM node keyed by the render id. Serialize
 * renders so React Strict Mode's double effect cannot interleave two renders.
 */
function renderMermaid(id: string, code: string) {
  const result = renderQueue.then(async () => {
    const mermaid = await loadMermaid();
    return mermaid.default.render(id, code);
  });
  renderQueue = result.catch(() => undefined);
  return result;
}

/**
 * Client-side Mermaid renderer. The actual <svg> is produced by
 * `mermaid.render()` and inserted as markup; the container stays mounted
 * during loading so the ref is always available.
 */
export function MermaidRenderer({
  code,
  type,
  caption,
  className = "",
  variant = "card",
  maxHeight = 290,
}: MermaidRendererProps) {
  const [result, setResult] = useState<RenderResult | null>(null);

  const isEmpty = !code.trim();
  const resultMatchesCode = result?.code === code;
  const status: RenderStatus = isEmpty
    ? "error"
    : resultMatchesCode
      ? result.status
      : "loading";
  const error = isEmpty
    ? "No diagram code provided"
    : resultMatchesCode
      ? result.error ?? null
      : null;
  const rawSvg =
    !isEmpty && resultMatchesCode && result?.status === "ready"
      ? result.svg ?? ""
      : "";

  // Strip fixed Mermaid pixel dimensions before React inserts the markup so
  // the diagram fits its pane instead of overflowing or clipping.
  const fittedSvg = useMemo(
    () => (rawSvg ? fitMermaidSvg(rawSvg, maxHeight) : ""),
    [rawSvg, maxHeight],
  );

  useEffect(() => {
    if (!code.trim()) return;

    let cancelled = false;
    const renderId = `present-ppt-mermaid-${++renderSequence}`;

    async function render() {
      try {
        const { svg } = await renderMermaid(
          renderId,
          prepareMermaidCode(code),
        );
        if (cancelled) return;

        // Let React own the markup. Writing innerHTML imperatively here gets
        // wiped by the next re-render (including the loading→ready transition).
        setResult({ code, status: "ready", svg });
      } catch (err) {
        if (cancelled) return;
        setResult({
          code,
          status: "error",
          error: err instanceof Error ? err.message : "Failed to render diagram",
        });
        console.error("Mermaid render error:", err);
      } finally {
        // Mermaid sometimes leaves its scratch node in the document.
        document.getElementById(renderId)?.remove();
      }
    }

    void render();

    return () => {
      cancelled = true;
      document.getElementById(renderId)?.remove();
    };
  }, [code]);

  const slideVariant = variant === "slide";
  const rootClassName = slideVariant
    ? `slide-theme-isolated flex h-full w-full min-h-0 flex-col ${className}`
    : `rounded-lg border border-slate-200 bg-white p-3 ${className}`;
  const outputHeight = slideVariant ? "h-full" : "h-[230px]";

  return (
    <div
      className={rootClassName}
      data-slide-theme={slideVariant ? "light" : undefined}
    >
      {caption ? (
        <p
          className={`mb-2 text-center font-medium text-slate-700 ${
            slideVariant ? "text-[11px]" : "text-sm"
          }`}
        >
          {caption}
        </p>
      ) : null}

      <div
        data-diagram-type={type}
        aria-label={caption ?? "Mermaid diagram"}
        aria-busy={status === "loading"}
        className={`mermaid-output ${outputHeight} w-full overflow-hidden ${
          status === "ready" ? "flex items-center justify-center" : "hidden"
        }`}
        dangerouslySetInnerHTML={{ __html: fittedSvg }}
      />

      {status === "loading" && (
        <div
          className={`flex items-center justify-center ${
            slideVariant ? "min-h-[120px] flex-1" : "min-h-[200px]"
          }`}
        >
          <div className="flex flex-col items-center gap-2 text-slate-500">
            <Spinner className="h-8 w-8" />
            <span className="text-sm">Rendering diagram…</span>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4">
          <div className="mb-2 flex items-center gap-2 text-red-800">
            <svg className="h-5 w-5 shrink-0" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
            </svg>
            <span className="font-medium">Failed to render diagram</span>
          </div>
          <p className="text-sm text-red-700">{error}</p>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-red-600 hover:text-red-800">
              Show raw Mermaid code
            </summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-slate-100 p-3 text-xs text-slate-800">
              {code}
            </pre>
          </details>
        </div>
      )}
    </div>
  );
}

/**
 * Raw code viewer for debugging
 */
export function MermaidCodeViewer({ code, readOnly = true }: { code: string; readOnly?: boolean }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 bg-slate-100">
        <span className="text-xs font-medium text-slate-600 uppercase tracking-wide">Mermaid Source</span>
        {readOnly && (
          <span className="text-xs text-slate-500">Read-only</span>
        )}
      </div>
      <pre className="p-3 text-xs overflow-x-auto max-h-[300px] overflow-y-auto">
        <code className="text-slate-800 font-mono">{code}</code>
      </pre>
    </div>
  );
}
