export function IntakeSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-0 flex-1 overflow-hidden p-4"
    >
      <div className="animate-pulse space-y-6">
        <div className="rounded-lg border border-slate-200 p-5">
          <div className="h-6 w-32 rounded bg-slate-200" />
          <div className="mt-3 h-4 w-64 rounded bg-slate-100" />
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="space-y-2">
                <div className="h-3.5 w-24 rounded bg-slate-100" />
                <div className="h-10 rounded-md bg-slate-100" />
              </div>
            ))}
          </div>
          <div className="mt-4 space-y-2">
            <div className="h-3.5 w-28 rounded bg-slate-100" />
            <div className="h-10 rounded-md bg-slate-100" />
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 p-5">
          <div className="h-6 w-24 rounded bg-slate-200" />
          <div className="mt-3 h-4 w-72 rounded bg-slate-100" />
          <div className="mt-5 space-y-2">
            <div className="h-3.5 w-32 rounded bg-slate-100" />
            <div className="h-24 rounded-md bg-slate-100" />
          </div>
        </div>
      </div>
      <span className="sr-only">Loading intake…</span>
    </div>
  );
}
