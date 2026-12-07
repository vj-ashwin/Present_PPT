import { Suspense } from "react";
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
          <p className="text-sm text-slate-500">Loading project…</p>
        </main>
      }
    >
      <ProjectContent params={params} />
    </Suspense>
  );
}
