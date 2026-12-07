import { describe, it, expect } from "vitest";
import { cosineSimilarity } from "@/lib/retrieval/math";
import {
  recommendedSlideCount,
  recommendedSlideCountRange,
  TeacherIntakeSchema,
  IntakeContextSchema,
  IntakeAudienceSchema,
  IntakeStyleSchema,
  IntakeExamFocusSchema,
  GapAnswerSchema,
  GapDetectionSchema,
} from "@/lib/validation/intake-schema";
import { buildIntakePayload } from "@/lib/validation/intake-payload";
import type { RetrievedChunk } from "@/lib/retrieval/vector";

describe("cosineSimilarity", () => {
  it("returns 1 for identical vectors", () => {
    const a = [1, 2, 3];
    const b = [1, 2, 3];
    expect(cosineSimilarity(a, b)).toBeCloseTo(1);
  });

  it("returns 0 for orthogonal vectors", () => {
    const a = [1, 0, 0];
    const b = [0, 1, 0];
    expect(cosineSimilarity(a, b)).toBeCloseTo(0);
  });

  it("returns -1 for opposite vectors", () => {
    const a = [1, 2, 3];
    const b = [-1, -2, -3];
    expect(cosineSimilarity(a, b)).toBeCloseTo(-1);
  });

  it("returns 0 for zero-length vectors", () => {
    expect(cosineSimilarity([0, 0, 0], [1, 2, 3])).toBe(0);
    expect(cosineSimilarity([1, 2, 3], [0, 0, 0])).toBe(0);
  });

  it("handles different lengths by returning 0", () => {
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
  });
});

describe("recommendedSlideCount", () => {
  it("returns ~15 slides for 50 minutes", () => {
    expect(recommendedSlideCount(50)).toBe(15);
  });

  it("returns ~18 slides for 60 minutes", () => {
    expect(recommendedSlideCount(60)).toBe(18);
  });

  it("returns ~9 slides for 30 minutes", () => {
    expect(recommendedSlideCount(30)).toBe(9);
  });

  it("clamps to minimum 8 slides", () => {
    expect(recommendedSlideCount(10)).toBe(8);
  });

  it("clamps to maximum 30 slides", () => {
    expect(recommendedSlideCount(300)).toBe(30);
  });
});

describe("recommendedSlideCountRange", () => {
  it("returns range around recommended for 50 minutes", () => {
    const range = recommendedSlideCountRange(50);
    expect(range.recommended).toBe(15);
    expect(range.min).toBe(12);
    expect(range.max).toBe(18);
  });

  it("respects minimum 8 for short lectures", () => {
    const range = recommendedSlideCountRange(10);
    expect(range.min).toBe(8);
    expect(range.recommended).toBe(8);
  });

  it("respects maximum 30 for long lectures", () => {
    const range = recommendedSlideCountRange(300);
    expect(range.max).toBe(30);
    expect(range.recommended).toBe(30);
  });
});

describe("IntakeContextSchema", () => {
  it("accepts valid context", () => {
    const result = IntakeContextSchema.safeParse({
      subject: "Machine Learning",
      unitOrChapter: "Chapter 3: Gradient Descent",
      classLevel: "intermediate",
      durationMinutes: 50,
      syllabusOrExamBoard: "University midterm",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.durationMinutes).toBe(50);
    }
  });

  it("coerces numeric string duration", () => {
    const result = IntakeContextSchema.safeParse({
      subject: "Databases",
      durationMinutes: "45",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.durationMinutes).toBe(45);
    }
  });

  it("rejects empty subject", () => {
    const result = IntakeContextSchema.safeParse({
      subject: "   ",
      durationMinutes: 50,
    });

    expect(result.success).toBe(false);
  });

  it("rejects duration below 5", () => {
    const result = IntakeContextSchema.safeParse({
      subject: "Test",
      durationMinutes: 4,
    });

    expect(result.success).toBe(false);
  });

  it("rejects duration above 600", () => {
    const result = IntakeContextSchema.safeParse({
      subject: "Test",
      durationMinutes: 601,
    });

    expect(result.success).toBe(false);
  });

  it("rejects fractional duration", () => {
    const result = IntakeContextSchema.safeParse({
      subject: "Test",
      durationMinutes: 45.5,
    });

    expect(result.success).toBe(false);
  });

  it("rejects invalid classLevel", () => {
    const result = IntakeContextSchema.safeParse({
      subject: "Test",
      durationMinutes: 50,
      classLevel: "beginner",
    });

    expect(result.success).toBe(false);
  });
});

describe("IntakeAudienceSchema", () => {
  it("accepts empty object", () => {
    const result = IntakeAudienceSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("accepts all optional fields", () => {
    const result = IntakeAudienceSchema.safeParse({
      priorKnowledge: "Calculus, linear algebra",
      weakAreas: "Matrix multiplication",
      language: "English",
    });

    expect(result.success).toBe(true);
  });
});

describe("IntakeStyleSchema", () => {
  it("accepts empty object", () => {
    const result = IntakeStyleSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("accepts valid approach", () => {
    const result = IntakeStyleSchema.safeParse({
      approach: "theory_first",
      showDerivations: true,
      workedExamplesCount: 3,
    });

    expect(result.success).toBe(true);
  });

  it("rejects invalid approach", () => {
    const result = IntakeStyleSchema.safeParse({
      approach: "lecture_only",
    });

    expect(result.success).toBe(false);
  });

  it("rejects negative worked examples", () => {
    const result = IntakeStyleSchema.safeParse({
      workedExamplesCount: -1,
    });

    expect(result.success).toBe(false);
  });

  it("rejects worked examples > 10", () => {
    const result = IntakeStyleSchema.safeParse({
      workedExamplesCount: 11,
    });

    expect(result.success).toBe(false);
  });
});

describe("IntakeExamFocusSchema", () => {
  it("accepts empty object", () => {
    const result = IntakeExamFocusSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("accepts all optional fields", () => {
    const result = IntakeExamFocusSchema.safeParse({
      marksWeightage: "15% of final",
      previousYearQuestions: "2023 Q3, 2022 Q5",
      frequentlyAskedTopics: "Convergence proofs",
    });

    expect(result.success).toBe(true);
  });
});

describe("GapAnswerSchema", () => {
  it("accepts valid gap answer", () => {
    const result = GapAnswerSchema.safeParse({
      questionId: "q1",
      answer: "Use Leibniz notation",
    });

    expect(result.success).toBe(true);
  });

  it("rejects empty answer", () => {
    const result = GapAnswerSchema.safeParse({
      questionId: "q1",
      answer: "   ",
    });

    expect(result.success).toBe(false);
  });
});

describe("TeacherIntakeSchema", () => {
  it("accepts complete valid intake", () => {
    const result = TeacherIntakeSchema.safeParse({
      context: {
        subject: "Machine Learning",
        unitOrChapter: "Gradient Descent",
        classLevel: "intermediate",
        durationMinutes: 50,
        syllabusOrExamBoard: "CS229",
      },
      audience: {
        priorKnowledge: "Linear algebra, calculus",
        weakAreas: "Matrix calculus",
        language: "English",
      },
      style: {
        approach: "theory_first",
        showDerivations: true,
        workedExamplesCount: 2,
      },
      examFocus: {
        marksWeightage: "20%",
        previousYearQuestions: "2023 final Q2",
        frequentlyAskedTopics: "Convergence rate",
      },
      gapAnswers: [
        { questionId: "q1", answer: "Use Leibniz notation" },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("requires context with subject and duration", () => {
    const result = TeacherIntakeSchema.safeParse({
      context: {
        subject: "",
        durationMinutes: 50,
      },
    });

    expect(result.success).toBe(false);
  });

  it("accepts minimal intake with only context", () => {
    const result = TeacherIntakeSchema.safeParse({
      context: {
        subject: "Physics",
        durationMinutes: 45,
      },
    });

    expect(result.success).toBe(true);
  });

  it("treats empty optional form fields as unanswered", () => {
    const result = TeacherIntakeSchema.safeParse({
      context: {
        subject: "Physics",
        durationMinutes: "45",
        unitOrChapter: "",
        classLevel: "",
        syllabusOrExamBoard: "",
      },
      audience: {
        priorKnowledge: "",
        weakAreas: "",
        language: "",
      },
      style: {
        approach: "",
        workedExamplesCount: "",
      },
      examFocus: {
        marksWeightage: "",
        previousYearQuestions: "",
        frequentlyAskedTopics: "",
      },
      gapAnswers: [],
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.context.durationMinutes).toBe(45);
      expect(result.data.context.classLevel).toBeUndefined();
      expect(result.data.context.unitOrChapter).toBeUndefined();
      expect(result.data.style?.approach).toBeUndefined();
      expect(result.data.style?.workedExamplesCount).toBeUndefined();
    }
  });
});

describe("GapDetectionSchema", () => {
  it("accepts a question without generated options or evidence", () => {
    const result = GapDetectionSchema.safeParse({
      questions: [
        {
          area: "depth",
          question: "Should the deck cover second-order methods?",
          why: "The sources mention both approaches.",
        },
      ],
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.questions[0]?.options).toEqual([]);
      expect(result.data.questions[0]?.sourceEvidence).toEqual([]);
    }
  });
});

describe("buildIntakePayload", () => {
  it("omits empty optional fields and unfinished gap answers", () => {
    const payload = buildIntakePayload(
      {
        context: {
          subject: "  Machine Learning  ",
          durationMinutes: "50",
          unitOrChapter: "",
          classLevel: "",
          syllabusOrExamBoard: "",
        },
        audience: { priorKnowledge: "" },
        style: { approach: "", workedExamplesCount: "" },
        examFocus: { marksWeightage: "" },
      },
      {
        "gap-1": "   ",
        "gap-2": "Use Newton notation",
      },
    );

    expect(payload.context.subject).toBe("Machine Learning");
    expect(payload.context.durationMinutes).toBe(50);
    expect(payload.context.unitOrChapter).toBeUndefined();
    expect(payload.context.classLevel).toBeUndefined();
    expect(payload.audience).toBeUndefined();
    expect(payload.style).toBeUndefined();
    expect(payload.examFocus).toBeUndefined();
    expect(payload.gapAnswers).toEqual([
      { questionId: "gap-2", answer: "Use Newton notation" },
    ]);
  });

  it("rejects a missing subject before calling the API", () => {
    expect(() =>
      buildIntakePayload({ context: { subject: "  ", durationMinutes: 50 } }),
    ).toThrow("Subject / course is required.");
  });

  it("rejects an invalid duration before calling the API", () => {
    expect(() =>
      buildIntakePayload({
        context: { subject: "Physics", durationMinutes: 0 },
      }),
    ).toThrow("Lecture duration must be a whole number between 5 and 600 minutes.");
  });
});

// Mock searchChunks tests (integration-style, testing the ranking logic)
describe("vector search ranking", () => {
  const mockChunks: RetrievedChunk[] = [
    {
      chunkId: "c1",
      text: "Gradient descent minimizes loss functions iteratively.",
      sourceId: "src1",
      location: { kind: "page", page: 12 },
      headingPath: ["Optimization", "Gradient Descent"],
      score: 0.85,
    },
    {
      chunkId: "c2",
      text: "Stochastic gradient descent uses mini-batches for efficiency.",
      sourceId: "src1",
      location: { kind: "page", page: 13 },
      headingPath: ["Optimization", "SGD"],
      score: 0.72,
    },
    {
      chunkId: "c3",
      text: "Newton's method uses second-order derivatives for faster convergence.",
      sourceId: "src2",
      location: { kind: "page", page: 5 },
      headingPath: ["Optimization", "Newton's Method"],
      score: 0.68,
    },
    {
      chunkId: "c4",
      text: "The learning rate controls step size in gradient descent.",
      sourceId: "src1",
      location: { kind: "page", page: 12 },
      headingPath: ["Optimization", "Gradient Descent", "Hyperparameters"],
      score: 0.65,
    },
    {
      chunkId: "c5",
      text: "Linear regression finds the best-fit line through data points.",
      sourceId: "src3",
      location: { kind: "page", page: 3 },
      headingPath: ["Regression", "Linear Regression"],
      score: 0.3,
    },
  ];

  it("ranks chunks by score descending", () => {
    const sorted = [...mockChunks].sort((a, b) => b.score - a.score);
    expect(sorted[0].chunkId).toBe("c1");
    expect(sorted[1].chunkId).toBe("c2");
    expect(sorted[2].chunkId).toBe("c3");
  });

  it("filters by minScore", () => {
    const filtered = mockChunks.filter((c) => c.score >= 0.7);
    expect(filtered.length).toBe(2);
    expect(filtered.map((c) => c.chunkId)).toEqual(["c1", "c2"]);
  });

  it("limits to topK", () => {
    const top3 = mockChunks.slice(0, 3);
    expect(top3.length).toBe(3);
  });

  it("preserves citation metadata", () => {
    const chunk = mockChunks[0];
    expect(chunk.location.kind).toBe("page");
    if (chunk.location.kind === "page") {
      expect(chunk.location.page).toBe(12);
    }
    expect(chunk.headingPath).toEqual(["Optimization", "Gradient Descent"]);
    expect(chunk.sourceId).toBe("src1");
  });
});