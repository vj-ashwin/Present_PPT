type DocData = Record<string, unknown>;
type Filter = { field: string; op: string; value: unknown };

function fieldOf(data: DocData, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>((value, key) => (value as DocData | undefined)?.[key], data);
}

/** Small in-memory Firestore covering the calls the server routes make. */
export function createFakeFirestore(initial: Record<string, DocData> = {}) {
  const docs = new Map<string, DocData>(Object.entries(initial));
  const queries: Filter[][] = [];
  let nextId = 0;

  const makeDoc = (path: string) => ({
    path,
    id: path.slice(path.lastIndexOf("/") + 1),
    collection: (name: string) => makeCollection(`${path}/${name}`),
    async get() {
      return snapshot(path);
    },
    async set(data: DocData, options?: { merge?: boolean }) {
      docs.set(path, options?.merge ? { ...docs.get(path), ...data } : { ...data });
    },
    async update(data: DocData) {
      if (!docs.has(path)) throw new Error(`No document at ${path}`);
      docs.set(path, { ...docs.get(path), ...data });
    },
    async delete() {
      docs.delete(path);
    },
  });

  const snapshot = (path: string) => {
    const data = docs.get(path);
    const ref = makeDoc(path);
    return {
      id: ref.id,
      ref,
      exists: data !== undefined,
      data: () => (data ? { ...data } : undefined),
    };
  };

  const makeQuery = (base: string, filters: Filter[]) => {
    const query = {
      where: (field: string, op: string, value: unknown) =>
        makeQuery(base, [...filters, { field, op, value }]),
      select: () => query,
      orderBy: () => query,
      limit: () => query,
      startAfter: () => query,
      async get() {
        queries.push(filters);
        const matches = [...docs].filter(
          ([path, data]) =>
            path.startsWith(`${base}/`) &&
            !path.slice(base.length + 1).includes("/") &&
            filters.every(({ field, op, value }) =>
              op === "in"
                ? (value as unknown[]).includes(fieldOf(data, field))
                : fieldOf(data, field) === value,
            ),
        );
        return { docs: matches.map(([path]) => snapshot(path)) };
      },
    };
    return query;
  };

  const makeCollection = (base: string) => ({
    ...makeQuery(base, []),
    doc: (id?: string) => makeDoc(`${base}/${id ?? `auto-${(nextId += 1)}-id`}`),
  });

  type Ref = ReturnType<typeof makeDoc>;
  const db = {
    collection: makeCollection,
    batch() {
      const staged: Array<() => Promise<void>> = [];
      return {
        set: (ref: Ref, data: DocData) => staged.push(() => ref.set(data)),
        async commit() {
          for (const write of staged) await write();
        },
      };
    },
    async runTransaction<T>(
      callback: (transaction: {
        get: (ref: Ref) => ReturnType<Ref["get"]>;
        set: (ref: Ref, data: DocData) => void;
        update: (ref: Ref, data: DocData) => void;
      }) => Promise<T>,
    ): Promise<T> {
      const staged: Array<() => Promise<void>> = [];
      const result = await callback({
        get: (ref) => ref.get(),
        set: (ref, data) => void staged.push(() => ref.set(data)),
        update: (ref, data) => void staged.push(() => ref.update(data)),
      });
      for (const write of staged) await write();
      return result;
    },
  };

  return { db, docs, queries };
}
