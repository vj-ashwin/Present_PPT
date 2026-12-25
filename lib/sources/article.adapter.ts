import type {
  NormalizedChunk,
  SourceAdapter,
  SourceMetadata,
  SourceInput,
} from "./types";
import { articleUrlSchema } from "@/lib/validation/source-schema";
import { publicFetch } from "@/lib/security/public-fetch";
import { assertPublicHttpUrl, readCapped } from "@/lib/security/safe-fetch";
import { chunkHtmlDocument } from "./html-chunker";

const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 5 * 1024 * 1024;

/** Uses the declared charset; unknown labels fall back to UTF-8. */
function decodeHtml(bytes: Buffer, contentType: string): string {
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(
      bytes.subarray(0, 2048).toString("latin1"),
    )?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/**
 * Fetches the article without letting the runtime follow redirects blindly.
 * Every hop is re-validated, including its resolved address, so an external
 * page cannot bounce the server into localhost or a private network.
 */
async function fetchArticle(
  url: string,
  signal: AbortSignal,
): Promise<string> {
  let currentUrl = await assertPublicHttpUrl(url);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await publicFetch(currentUrl, {
      signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; Present_PPT/1.0; +https://github.com/vj-ashwin/Present_PPT)",
        Accept: "text/html,application/xhtml+xml",
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();

      if (!location) {
        throw new Error("The article URL redirected without a destination.");
      }

      if (redirects === MAX_REDIRECTS) {
        throw new Error("The article URL redirected too many times.");
      }

      const nextUrl = new URL(location, currentUrl);
      const validated = articleUrlSchema.safeParse(nextUrl.href);
      if (!validated.success) {
        throw new Error(
          "The article URL redirected to a blocked or unsupported address.",
        );
      }

      currentUrl = await assertPublicHttpUrl(validated.data);
      continue;
    }

    if (!response.ok) {
      throw new Error(
        `The article URL returned HTTP ${response.status}. The page may require a login or block automated readers.`,
      );
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      throw new Error(
        "The URL did not return an HTML article. Use a direct article page instead.",
      );
    }

    return decodeHtml(
      await readCapped(response, MAX_HTML_BYTES, "article page"),
      contentType,
    );
  }

  throw new Error("The article URL redirected too many times.");
}

interface ArticleExtractorLibraries {
  parseHtmlDocument: typeof import("./html-document").parseHtmlDocument;
  Readability: typeof import("@mozilla/readability").Readability;
}

/**
 * linkedom and Readability are loaded only when an article is actually ingested.
 * Keeping them out of module scope stops an article-parser failure from
 * breaking source listing, uploads, or other source types at runtime.
 */
async function loadArticleExtractor(): Promise<ArticleExtractorLibraries> {
  try {
    const [{ parseHtmlDocument }, { Readability }] = await Promise.all([
      import("./html-document"),
      import("@mozilla/readability"),
    ]);
    return { parseHtmlDocument, Readability };
  } catch (error) {
    console.error("Article extraction libraries failed to load:", error);
    throw new Error(
      "Could not read this article because the article extractor is unavailable.",
    );
  }
}

async function extractArticle(
  html: string,
  sourceUrl: string,
): Promise<NormalizedChunk[]> {
  const { parseHtmlDocument, Readability } = await loadArticleExtractor();

  try {
    const document = parseHtmlDocument(html);
    // Readability rewrites the document, so the title is read first.
    const pageTitle = document.title.trim();
    const article = new Readability(document).parse();
    const title = article?.title?.trim() || pageTitle || sourceUrl;

    if (!article?.content || !article.textContent?.trim()) {
      throw new Error(
        "Could not read this article: no readable article text was found. The page may require a login, hide its content behind scripts, or block automated readers.",
      );
    }

    const chunks = chunkHtmlDocument(
      parseHtmlDocument(article.content),
      sourceUrl,
      { kind: "url", url: sourceUrl },
      [title],
    );

    if (chunks.length === 0) {
      throw new Error("Could not read this article: no readable text was found.");
    }

    return chunks;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith("Could not read this article")
    ) {
      throw error;
    }

    console.error("Article content extraction failed:", error);
    throw new Error(
      "Could not read this article. The page may require a login, hide its content behind scripts, or block automated readers.",
    );
  }
}

export class ArticleAdapter implements SourceAdapter {
  canHandle(input: SourceInput): boolean {
    return input.type === "article";
  }

  async ingest(input: SourceInput): Promise<NormalizedChunk[]> {
    if (input.type !== "article") {
      throw new Error("ArticleAdapter can only ingest article URLs.");
    }

    const parsedUrl = articleUrlSchema.safeParse(input.url);
    if (!parsedUrl.success) {
      throw new Error(parsedUrl.error.issues[0]?.message ?? "Invalid article URL.");
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    try {
      const html = await fetchArticle(
        parsedUrl.data,
        controller.signal,
      );

      return await extractArticle(html, parsedUrl.data);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("The article request timed out after 15 seconds.");
      }

      if (error instanceof Error) {
        throw error;
      }

      throw new Error("Article extraction failed.");
    } finally {
      clearTimeout(timeoutId);
    }
  }

  getMetadata(): SourceMetadata {
    return {
      status: "ready",
      addedAt: Date.now(),
      updatedAt: Date.now(),
    };
  }
}
