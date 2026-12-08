import { redirect } from "next/navigation";

export default async function IntakePageWrapper({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  redirect(`/projects/${projectId}?tab=intake`);
}