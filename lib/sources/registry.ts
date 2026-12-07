import type { SourceAdapter, SourceInput } from "./types";
import { PdfAdapter } from "./pdf.adapter";
import { DocxAdapter } from "./docx.adapter";
import { PptxAdapter } from "./pptx.adapter";
import { YoutubeAdapter } from "./youtube.adapter";
import { ArticleAdapter } from "./article.adapter";

/** Adapter instances keyed by the source type they handle. */
export function getAdapters(): Record<SourceInput["type"], SourceAdapter> {
  return {
    pdf: new PdfAdapter(),
    docx: new DocxAdapter(),
    pptx: new PptxAdapter(),
    youtube: new YoutubeAdapter(),
    article: new ArticleAdapter(),
  };
}

export type AdapterRegistry = ReturnType<typeof getAdapters>;

/** Return the adapter registered for the given input type. */
export function findAdapter(
  registry: AdapterRegistry,
  input: SourceInput,
): SourceAdapter {
  return registry[input.type];
}
