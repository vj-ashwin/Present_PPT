export function PageShell({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: React.ReactNode;
}) {
  return (
    <article className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-slate-900">{title}</h1>
      {intro ? <p className="mt-3 text-slate-600">{intro}</p> : null}
      <div className="mt-8">{children}</div>
    </article>
  );
}

export function Section({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <section className="mt-8 first:mt-0">
      <h2 className="text-xl font-semibold text-slate-900">{heading}</h2>
      <div className="mt-3 space-y-3 leading-7 text-slate-700">{children}</div>
    </section>
  );
}

export function EntryList({
  entries,
  empty,
}: {
  entries: Array<{ href: string; title: string; description: string; date: string }>;
  empty: string;
}) {
  if (entries.length === 0) return <p className="text-slate-600">{empty}</p>;
  return (
    <ul className="space-y-6">
      {entries.map((entry) => (
        <li key={entry.href} className="border-b border-slate-200 pb-6">
          <a href={entry.href} className="text-lg font-semibold text-slate-900 underline-offset-4 hover:underline">
            {entry.title}
          </a>
          <p className="mt-1 text-slate-600">{entry.description}</p>
          <p className="mt-1 text-xs text-slate-500">{entry.date}</p>
        </li>
      ))}
    </ul>
  );
}
