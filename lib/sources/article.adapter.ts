import type {
  NormalizedChunk,
  SourceAdapter,
  SourceMetadata,
  SourceInput,
} from "./types";
import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import { articleUrlSchema } from "@/lib/validation/source-schema";
import { chunkHtmlDocument } from "./html-chunker";

const MAX_REDIRECTS = 5;

interface ArticleResponse {
  html: string;
  finalUrl: string;
}

/**
 * Fetches the article without letting the runtime follow redirects blindly.
 * Every redirect target is re-validated with the same public-URL schema so an
 * external page cannot bounce the server into localhost or a private network.
 */
async function fetchArticle(
  url: string,
  signal: AbortSignal,
): Promise<ArticleResponse> {
  let currentUrl = new URL(url);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await fetch(currentUrl, {
      signal,
      redirect: "manual",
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

      currentUrl = new URL(validated.data);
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

    return {
      html: await response.text(),
      finalUrl: currentUrl.href,
    };
  }

  throw new Error("The article URL redirected too many times.");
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
      const { html, finalUrl } = await fetchArticle(
        parsedUrl.data,
        controller.signal,
      );

      const dom = new JSDOM(html, { url: finalUrl });
      const article = new Readability(dom.window.document).parse();
      const title =
        article?.title?.trim() || dom.window.document.title.trim() || parsedUrl.data;

      if (!article?.content || !article.textContent?.trim()) {
        throw new Error(
          "Could not extract readable article text. The page may require a login, hide its content behind scripts, or block automated readers.",
        );
      }

      const contentDom = new JSDOM(article.content, { url: finalUrl });
      const chunks = chunkHtmlDocument(
        contentDom.window.document,
        parsedUrl.data,
        { kind: "url", url: parsedUrl.data },
        [title],
      );

      if (chunks.length === 0) {
        throw new Error("Could not extract readable article text.");
      }

      return chunks;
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
