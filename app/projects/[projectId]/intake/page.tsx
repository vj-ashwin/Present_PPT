import { Suspense } from "react";
import { IntakePage } from "./intake-client";

async function IntakeContent({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <IntakePage projectId={projectId} />;
}

export default function IntakePageWrapper({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-4xl items-center justify-center px-6">
          <p className="text-sm text-slate-500">Loading intake…</p>
        </main>
      }
    >
      <IntakeContent params={params} />
    </Suspense>
  );
}