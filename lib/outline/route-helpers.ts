import "server-only";

import { getAdminDb } from "@/lib/firebase/admin";
import type { TeacherIntake, GapAnswer } from "@/lib/validation/intake-schema";

export async function loadIntakeAndGaps(projectRef: FirebaseFirestore.DocumentReference): Promise<{
  intake: TeacherIntake | null;
  gapAnswers: GapAnswer[];
}> {
  const [intakeSnap, gapsSnap] = await Promise.all([
    projectRef.collection("intake").doc("answers").get(),
    projectRef.collection("intake").doc("gaps").get(),
  ]);

  let intake: TeacherIntake | null = null;
  let gapAnswers: GapAnswer[] = [];

  if (intakeSnap.exists) {
    const data = intakeSnap.data();
    if (data) intake = data as TeacherIntake;
  }

  if (gapsSnap.exists) {
    const data = gapsSnap.data();
    if (data && Array.isArray((data as { questions?: unknown }).questions)) {
      gapAnswers = (data as { questions?: GapAnswer[] }).questions ?? [];
    }
  }

  return { intake, gapAnswers };
}