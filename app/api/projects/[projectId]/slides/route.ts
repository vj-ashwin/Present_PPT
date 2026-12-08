import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { generateSlideDeck, regenerateSlide, type SlideGenerationInput, type SingleSlideRegenerationInput } from "@/lib/generation/slides";
import {
  loadActiveOutline,
  saveActiveOutline,
  serializeOutlineResponse,
} from "@/lib/outline/store";
import { loadIntakeAndGaps } from "@/lib/outline/route-helpers";
import { SlideDeckSchema, SlideDeckVersionSchema, type SlideDeck, type Slide, type LayoutType } from "@/lib/validation/slide-schema";

export const maxDuration = 120;

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

const ACTIVE_DECK_ID = "active";
const DECK_HISTORY_LIMIT = 20;

interface DeckVersionSummary {
  versionId: string;
  title: string;
  slideCount: number;
  createdAt: string;
  generationProvider: string | null;
  generationModel: string | null;
}

function mapOutlineLayoutToDeck(layout: string): LayoutType {
  const mapping: Record<string, LayoutType> = {
    Title: "Title",
    Definition: "Definition",
    ConceptDiagram: "ConceptDiagram",
    FormulaExample: "WorkedExample",
    ComparisonTable: "ComparisonTable",
    Flowchart: "ConceptDiagram",
    Summary: "Summary",
    ExamQA: "ExamQA",
  };
  return mapping[layout] ?? "Definition";
}

async function getProjectRef(uid: string, projectId: string) {
  const db = getAdminDb();
  const projectRef = db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const projectSnap = await projectRef.get();
  if (!projectSnap.exists) {
    throw new ApiError("Project not found.", 404);
  }

  return projectRef;
}

function toIsoString(value: unknown): string | null {
  if (typeof value === "string") return value || null;
  if (!value || typeof value !== "object") return null;
  const ts = value as { toDate?: () => Date; _seconds?: number; seconds?: number };
  if (typeof ts.toDate === "function") {
    try {
      const date = ts.toDate();
      if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
    } catch { }
  }
  const seconds = ts._seconds ?? ts.seconds;
  if (typeof seconds === "number") return new Date(seconds * 1000).toISOString();
  return null;
}

async function loadActiveDeck(projectRef: FirebaseFirestore.DocumentReference): Promise<{ versionId: string; data: Record<string, unknown> } | null> {
  const snapshot = await projectRef.collection("decks").doc(ACTIVE_DECK_ID).get();
  if (!snapshot.exists) return null;
  const data = snapshot.data() ?? {};
  const versionId = typeof data.versionId === "string" && data.versionId.trim() ? data.versionId : ACTIVE_DECK_ID;
  return { versionId, data };
}

async function loadDeckHistory(projectRef: FirebaseFirestore.DocumentReference): Promise<DeckVersionSummary[]> {
  const snapshot = await projectRef
    .collection("decks")
    .orderBy("createdAt", "desc")
    .limit(DECK_HISTORY_LIMIT + 1)
    .get();

  return snapshot.docs
    .filter((doc) => doc.id !== ACTIVE_DECK_ID)
    .slice(0, DECK_HISTORY_LIMIT)
    .map((doc) => {
      const data = doc.data();
      return {
        versionId: doc.id,
        title: typeof data.title === "string" ? data.title : "Untitled deck",
        slideCount: Array.isArray(data.slides) ? data.slides.length : 0,
        createdAt: toIsoString(data.createdAt) ?? "",
        generationProvider:
          typeof data.generationProvider === "string" ? data.generationProvider : null,
        generationModel:
          typeof data.generationModel === "string" ? data.generationModel : null,
      };
    });
}

function serializeDeckResponse(deck: SlideDeck, versionId: string, raw: Record<string, unknown>, updatedAt = new Date().toISOString()): Record<string, unknown> {
  return {
    ...deck,
    versionId,
    createdAt: toIsoString(raw.createdAt) ?? updatedAt,
    updatedAt,
    generationProvider: typeof raw.generationProvider === "string" ? raw.generationProvider : null,
    generationModel: typeof raw.generationModel === "string" ? raw.generationModel : null,
  };
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    const [active, history] = await Promise.all([
      loadActiveDeck(projectRef),
      loadDeckHistory(projectRef),
    ]);

    return NextResponse.json(
      {
        deck: active ? serializeDeckResponse(active.data as SlideDeck, active.versionId, active.data) : null,
        history,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    const activeOutline = await loadActiveOutline(projectRef);
    if (!activeOutline) {
      throw new ApiError("No active outline found. Generate one first.", 404);
    }
    if (activeOutline.raw.approved !== true) {
      throw new ApiError("Approve the outline before generating slides.", 403);
    }

    const { intake, gapAnswers } = await loadIntakeAndGaps(projectRef);
    if (!intake) {
      throw new ApiError("No structured intake found. Complete the intake form first.", 400);
    }

    const { deck, provider, model, passagesUsed } = await generateSlideDeck({
      uid,
      projectId,
      outline: {
        title: activeOutline.data.title,
        learningObjectives: activeOutline.data.learningObjectives,
        slides: activeOutline.data.slides.map((s) => ({
          ...s,
          layoutType: mapOutlineLayoutToDeck(s.layoutType),
        })),
      },
      intake,
      gapAnswers,
    });

    const versionRef = projectRef.collection("decks").doc();
    const versionId = versionRef.id;
    const now = new Date().toISOString();
    const deckDoc = {
      ...deck,
      versionId,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    const batch = getAdminDb().batch();
    batch.set(versionRef, deckDoc);
    batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), { ...deckDoc, versionId });
    await batch.commit();

    const history = await loadDeckHistory(projectRef);

    return NextResponse.json(
      {
        deck: serializeDeckResponse(deck, versionId, deckDoc, now),
        history,
        provider,
        model,
        passagesUsed,
        message: "Slide deck generated successfully.",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);
    const db = getAdminDb();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const payload = body as Record<string, unknown>;
    const action = typeof payload.action === "string" ? payload.action : "";

    const active = await loadActiveDeck(projectRef);
    if (!active) {
      throw new ApiError("No active deck found. Generate one first.", 404);
    }

    const currentDeck = active.data as SlideDeck & { versionId?: string };

    if (action === "save-edits") {
      const edits = payload.deck;
      if (!edits || typeof edits !== "object") {
        throw new ApiError("Edits must include a valid deck object.", 400);
      }

      const parsed = SlideDeckSchema.safeParse(edits);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue?.path.join(".");
        throw new ApiError(
          issue ? (field ? `${field}: ${issue.message}` : issue.message) : "Invalid deck data.",
          400,
        );
      }

      const updatedDeck = {
        ...currentDeck,
        ...parsed.data,
        versionId: currentDeck.versionId ?? active.versionId,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      if (active.versionId !== ACTIVE_DECK_ID) {
        batch.set(projectRef.collection("decks").doc(active.versionId), updatedDeck);
      }
      batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), { ...updatedDeck, versionId: active.versionId });
      await batch.commit();

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(updatedDeck, active.versionId, updatedDeck),
          history,
          message: "Deck edits saved.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "reorder-slides") {
      const slideIds = payload.slideIds as string[];
      if (!Array.isArray(slideIds) || slideIds.length !== currentDeck.slides.length) {
        throw new ApiError("slideIds must be an array matching the current slide count.", 400);
      }

      const slideMap = new Map(currentDeck.slides.map((s) => [s.id, s]));
      const reordered = slideIds.map((id, idx) => {
        const slide = slideMap.get(id);
        if (!slide) throw new ApiError(`Slide ${id} not found.`, 400);
        return { ...slide, order: idx };
      });

      const updatedDeck = {
        ...currentDeck,
        slides: reordered,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      if (active.versionId !== ACTIVE_DECK_ID) {
        batch.set(projectRef.collection("decks").doc(active.versionId), updatedDeck);
      }
      batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), { ...updatedDeck, versionId: active.versionId });
      await batch.commit();

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(updatedDeck, active.versionId, updatedDeck),
          history,
          message: "Slides reordered.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "add-slide") {
      const newSlide = payload.slide as Slide;
      if (!newSlide || typeof newSlide !== "object") {
        throw new ApiError("New slide object is required.", 400);
      }

      const parsed = SlideDeckSchema.shape.slides.element.safeParse(newSlide);
      if (!parsed.success) {
        throw new ApiError("Invalid slide data.", 400);
      }

      const insertAt = typeof payload.at === "number" ? payload.at : currentDeck.slides.length;
      const newSlides = [...currentDeck.slides];
      newSlides.splice(insertAt, 0, { ...parsed.data, order: insertAt });
      newSlides.forEach((s, i) => (s.order = i));

      const updatedDeck = {
        ...currentDeck,
        slides: newSlides,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      if (active.versionId !== ACTIVE_DECK_ID) {
        batch.set(projectRef.collection("decks").doc(active.versionId), updatedDeck);
      }
      batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), { ...updatedDeck, versionId: active.versionId });
      await batch.commit();

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(updatedDeck, active.versionId, updatedDeck),
          history,
          message: "Slide added.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "delete-slide") {
      const slideId = typeof payload.slideId === "string" ? payload.slideId : "";
      if (!slideId) throw new ApiError("slideId is required.", 400);

      const newSlides = currentDeck.slides.filter((s) => s.id !== slideId);
      if (newSlides.length === currentDeck.slides.length) {
        throw new ApiError("Slide not found.", 404);
      }
      newSlides.forEach((s, i) => (s.order = i));

      const updatedDeck = {
        ...currentDeck,
        slides: newSlides,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      if (active.versionId !== ACTIVE_DECK_ID) {
        batch.set(projectRef.collection("decks").doc(active.versionId), updatedDeck);
      }
      batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), { ...updatedDeck, versionId: active.versionId });
      await batch.commit();

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(updatedDeck, active.versionId, updatedDeck),
          history,
          message: "Slide deleted.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "regenerate-slide") {
      const slideId = typeof payload.slideId === "string" ? payload.slideId : "";
      const instruction = typeof payload.instruction === "string" ? payload.instruction.trim() : "";
      if (!slideId) throw new ApiError("slideId is required.", 400);
      if (!instruction) throw new ApiError("Describe how the slide should change.", 400);

      const { slide, provider, model, passagesUsed } = await regenerateSlide({
        uid,
        projectId,
        deck: currentDeck,
        slideId,
        instruction,
      });

      const updatedDeck = {
        ...currentDeck,
        slides: currentDeck.slides.map((s) => (s.id === slideId ? slide : s)),
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      if (active.versionId !== ACTIVE_DECK_ID) {
        batch.set(projectRef.collection("decks").doc(active.versionId), updatedDeck);
      }
      batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), { ...updatedDeck, versionId: active.versionId });
      await batch.commit();

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(updatedDeck, active.versionId, updatedDeck),
          provider,
          model,
          passagesUsed,
          message: "Slide regenerated.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "load-version") {
      const versionId = typeof payload.versionId === "string" ? payload.versionId.trim() : "";
      if (!versionId || versionId === ACTIVE_DECK_ID) {
        throw new ApiError("Choose a saved deck version, not the active pointer.", 400);
      }

      const versionSnap = await projectRef.collection("decks").doc(versionId).get();
      if (!versionSnap.exists) throw new ApiError("Deck version not found.", 404);

      const versionData = versionSnap.data() ?? {};

      await projectRef.collection("decks").doc(ACTIVE_DECK_ID).set({
        ...versionData,
        versionId,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const history = await loadDeckHistory(projectRef);

      const loadedDeck = { ...versionData, versionId } as SlideDeck & { versionId: string };
      return NextResponse.json(
        {
          deck: serializeDeckResponse(loadedDeck, versionId, versionData),
          history,
          message: "Version loaded as active deck.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    throw new ApiError(
      "Unknown action. Use 'save-edits', 'reorder-slides', 'add-slide', 'delete-slide', 'regenerate-slide', or 'load-version'.",
      400,
    );
  } catch (error) {
    return errorResponse(error);
  }
}