import { LoadingState } from "@/components/ui/loading-state";

export default function Loading() {
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-4xl items-center justify-center px-6">
      <LoadingState label="Loading…" />
    </div>
  );
}
