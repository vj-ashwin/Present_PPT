import type {
  NormalizedChunk,
  SourceAdapter,
  SourceMetadata,
  SourceInput,
} from "./types";
import { fetchTranscript } from "youtube-transcript";
import { youtubeUrlSchema } from "@/lib/validation/source-schema";

const NO_TRANSCRIPT_MESSAGE =
  "No transcript is available for this video. Captions may be disabled or the video may not support transcripts.";
const SEGMENT_SECONDS = 60;

export class YoutubeAdapter implements SourceAdapter {
  canHandle(input: SourceInput): boolean {
    return input.type === "youtube";
  }

  async ingest(input: SourceInput): Promise<NormalizedChunk[]> {
    if (input.type !== "youtube") {
      throw new Error("YoutubeAdapter can only ingest YouTube URLs.");
    }

    const parsedUrl = youtubeUrlSchema.safeParse(input.url);
    if (!parsedUrl.success) {
      throw new Error(parsedUrl.error.issues[0]?.message ?? "Invalid YouTube URL.");
    }

    let transcript;

    try {
      // Prefer English captions, then fall back to whatever caption track the
      // video actually provides. Never silently substitute a translation when
      // an English track exists.
      try {
        transcript = await fetchTranscript(parsedUrl.data, { lang: "en" });
      } catch (englishError) {
        const message =
          englishError instanceof Error
            ? englishError.message.toLowerCase()
            : String(englishError).toLowerCase();

        if (!message.includes("language")) {
          throw englishError;
        }

        transcript = await fetchTranscript(parsedUrl.data);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

      if (
        message.includes("not available") ||
        message.includes("disabled") ||
        message.includes("no transcript") ||
        message.includes("transcript is disabled")
      ) {
        throw new Error(NO_TRANSCRIPT_MESSAGE);
      }

      throw new Error(
        `Could not retrieve the YouTube transcript. ${
          error instanceof Error ? error.message : "Unknown transcript error."
        }`,
      );
    }

    if (transcript.length === 0) {
      throw new Error(NO_TRANSCRIPT_MESSAGE);
    }

    const chunks: NormalizedChunk[] = [];
    let segmentStart = transcript[0].offset / 1000;
    let segmentText: string[] = [];

    const flush = () => {
      const text = segmentText.join(" ").trim();
      if (!text) return;

      chunks.push({
        text,
        sourceId: input.url,
        location: { kind: "timestamp", seconds: Math.floor(segmentStart) },
        headingPath: [],
      });
    };

    for (const entry of transcript) {
      const seconds = entry.offset / 1000;
      const text = entry.text.replace(/\s+/g, " ").trim();
      if (!text) continue;

      if (
        segmentText.length > 0 &&
        seconds - segmentStart >= SEGMENT_SECONDS
      ) {
        flush();
        segmentStart = seconds;
        segmentText = [];
      }

      segmentText.push(text);
    }

    flush();

    if (chunks.length === 0) {
      throw new Error(NO_TRANSCRIPT_MESSAGE);
    }

    return chunks;
  }

  getMetadata(): SourceMetadata {
    return {
      status: "ready",
      addedAt: Date.now(),
      updatedAt: Date.now(),
    };
  }
}
