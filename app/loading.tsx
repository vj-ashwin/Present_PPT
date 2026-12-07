import { LoadingState } from "@/components/ui/loading-state";

export default function Loading() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-4xl items-center justify-center px-6">
      <LoadingState label="Loading…" />
    </main>
  );
}
