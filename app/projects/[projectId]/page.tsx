import { Suspense } from "react";
import { LoadingState } from "@/components/ui/loading-state";
import { WorkspacePage } from "@/components/workspace/workspace-page";

async function ProjectContent({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <WorkspacePage projectId={projectId} />;
}

export default function ProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-full items-center justify-center px-6">
          <LoadingState label="Loading project…" />
        </main>
      }
    >
      <ProjectContent params={params} />
    </Suspense>
  );
}
