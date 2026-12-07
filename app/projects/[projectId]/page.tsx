import { Suspense } from "react";
import { LoadingState } from "@/components/ui/loading-state";
import { ProjectSources } from "./project-sources";

async function ProjectContent({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <ProjectSources projectId={projectId} />;
}

export default function ProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-4xl items-center justify-center px-6">
          <LoadingState label="Loading project…" />
        </main>
      }
    >
      <ProjectContent params={params} />
    </Suspense>
  );
}
