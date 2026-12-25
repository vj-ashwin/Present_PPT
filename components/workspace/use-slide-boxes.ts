"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api/client";
import {
  boxesForSlide,
  makeTextBox,
  planDiagramMove,
  planRemoteImageMove,
  planTextBoxMove,
  MAX_BOXES,
} from "@/lib/slides/boxes";
import type { DeckWithMeta, Slide } from "@/lib/validation/slide-schema";
import type { RunDeckChange, SlideImageBody } from "./use-slide-image";

interface SlideBoxesOptions {
  projectId: string;
  deck: DeckWithMeta | null;
  selectedSlide: Slide | null;
  updateSlide: (slideId: string, patch: Partial<Slide>) => void;
  runDeckChange: RunDeckChange;
  removeImage: () => Promise<boolean>;
}

/** Adds, deletes, and moves the boxes on a slide, including between slides. */
export function useSlideBoxes({
  projectId,
  deck,
  selectedSlide,
  updateSlide,
  runDeckChange,
  removeImage,
}: SlideBoxesOptions) {
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);

  const handleDeleteBox = (boxId: string) => {
    if (!selectedSlide) return;
    const boxes = boxesForSlide(selectedSlide);
    const box = boxes.find((candidate) => candidate.id === boxId);
    if (!box) return;
    const patch: Partial<Slide> = {
      boxes: boxes.filter((candidate) => candidate.id !== boxId),
    };
    if (box.kind === "body") patch.bullets = [];
    if (box.kind === "left") patch.leftColumn = [];
    if (box.kind === "right") patch.rightColumn = [];
    if (box.kind === "equation") patch.equation = undefined;
    if (box.kind === "table") patch.table = undefined;
    setSelectedBoxId(null);
    if (box.kind === "visual") {
      if (selectedSlide.storedImage) {
        void removeImage();
        updateSlide(selectedSlide.id, { boxes: patch.boxes });
        return;
      }
      patch.image = undefined;
      patch.mermaidCode = undefined;
      patch.mermaidType = undefined;
      patch.visual = undefined;
      patch.visualPreference = undefined;
    }
    updateSlide(selectedSlide.id, patch);
  };

  const handleAddTextBox = () => {
    if (!selectedSlide) return;
    const boxes = boxesForSlide(selectedSlide);
    if (boxes.length >= MAX_BOXES) return;
    const box = makeTextBox();
    updateSlide(selectedSlide.id, { boxes: [...boxes, box] });
    setSelectedBoxId(box.id);
  };

  const moveStoredImage = async (source: Slide, target: Slide) => {
    const stored = source.storedImage;
    if (!stored?.displayUrl) {
      setMoveNotice("This image is not ready to move yet. Try again in a moment.");
      return;
    }
    const sourceEndpoint = `/api/projects/${projectId}/slides/${encodeURIComponent(source.id)}/image`;
    const targetEndpoint = `/api/projects/${projectId}/slides/${encodeURIComponent(target.id)}/image`;
    try {
      const blob = await (await fetch(stored.displayUrl)).blob();
      const form = new FormData();
      form.set("file", new File([blob], "moved-image", { type: stored.contentType }));
      form.set("source", "upload");
      const body = await runDeckChange<SlideImageBody>(() =>
        apiFetch(targetEndpoint, { method: "POST", body: form }),
      );
      if (!body.slide) throw new Error("The server returned no slide.");
      await runDeckChange(() => apiFetch(sourceEndpoint, { method: "DELETE" }));
      const slot = boxesForSlide(source).find((box) => box.kind === "visual");
      updateSlide(target.id, {
        storedImage: body.slide.storedImage,
        image: undefined,
        visualPreference: "image",
        visual: { activeMode: "image" },
        boxes: [
          ...boxesForSlide({ ...target, storedImage: body.slide.storedImage }).filter((box) => box.kind !== "visual"),
          ...(slot ? [slot] : []),
        ],
      });
      updateSlide(source.id, {
        storedImage: undefined,
        visual: undefined,
        visualPreference: undefined,
        boxes: boxesForSlide(source).filter((box) => box.kind !== "visual"),
      });
      setMoveNotice(`Moved the image to slide ${target.order + 1}.`);
    } catch {
      setMoveNotice("The image could not be moved. It is still on this slide.");
    }
  };

  const handleDropOnSlide = (boxId: string, targetId: string) => {
    if (!deck || !selectedSlide || targetId === selectedSlide.id) return;
    const target = deck.slides.find((slide) => slide.id === targetId);
    if (!target) return;
    const box = boxesForSlide(selectedSlide).find((candidate) => candidate.id === boxId);
    if (!box) return;
    setMoveNotice(null);

    if (box.kind === "visual") {
      if (selectedSlide.storedImage) {
        void moveStoredImage(selectedSlide, target);
        return;
      }
      const plan = selectedSlide.mermaidCode?.trim()
        ? planDiagramMove(selectedSlide, target)
        : planRemoteImageMove(selectedSlide, target);
      if (!plan) return;
      updateSlide(selectedSlide.id, plan.source);
      updateSlide(target.id, plan.target);
      setMoveNotice(`Moved to slide ${target.order + 1}.`);
      return;
    }
    const plan = planTextBoxMove(selectedSlide, target, boxId);
    if (!plan) {
      setMoveNotice("There is no text in this box to move.");
      return;
    }
    updateSlide(selectedSlide.id, plan.source);
    updateSlide(target.id, plan.target);
    setSelectedBoxId(null);
    setMoveNotice(`Moved to slide ${target.order + 1}.`);
  };

  return {
    selectedBoxId,
    setSelectedBoxId,
    moveNotice,
    handleDeleteBox,
    handleAddTextBox,
    handleDropOnSlide,
  };
}
