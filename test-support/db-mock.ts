/**
 * Shared Drizzle DB test doubles for unit and authz specs.
 */

export interface SelectSequenceOptions {
  /** Reuse the last row batch if select() is called more times than batches provided. */
  repeatLast?: boolean;
  /** Attach a `.then` handler so awaiting the builder directly resolves to rows. */
  includeThen?: boolean;
}

/**
 * Builds a sequential `select()` mock that returns one row batch per call.
 * Supports chained `.from()`, `.innerJoin()`, `.leftJoin()`, `.where()`,
 * `.orderBy()`, `.limit()`, `.groupBy()`, `.for()`, and direct `await`.
 */
export function selectSequence(
  selectResults: unknown[][],
  options: SelectSequenceOptions = {},
) {
  const { repeatLast = false, includeThen = true } = options;
  const remaining = [...selectResults];
  const whereCalls: unknown[] = [];
  const selectFields: Record<string, unknown>[] = [];
  const orderCalls: unknown[][] = [];

  const select = jest.fn((fields?: Record<string, unknown>) => {
    selectFields.push(fields ?? {});
    const rows: unknown[] =
      repeatLast && remaining.length === 1
        ? (remaining[0] ?? [])
        : (remaining.shift() ?? []);
    const resolveRows = () =>
      Object.assign(Promise.resolve(rows), {
        for: () => Promise.resolve(rows),
      });

    const builder: Record<string, unknown> = {
      from: () => builder,
      innerJoin: () => builder,
      leftJoin: () => builder,
      groupBy: () => builder,
      where: (condition?: unknown) => {
        whereCalls.push(condition);
        return builder;
      },
      orderBy: jest.fn((...order: unknown[]) => {
        orderCalls.push(order);
        return resolveRows();
      }),
      limit: jest.fn(() => Promise.resolve(rows)),
      for: () => Promise.resolve(rows),
    };
    if (includeThen) {
      builder.then = (resolve: (value: unknown[]) => void) => resolve(rows);
    }
    return builder;
  });

  return { select, whereCalls, selectFields, orderCalls };
}

export interface MockDbOptions extends SelectSequenceOptions {
  /** Default row returned by insert/update `.returning()` and `.where()`. */
  defaultRow?: unknown;
  /** Default rows returned by `.delete().where()`. */
  defaultDeleteRows?: unknown[];
}

/**
 * Builds a mock DrizzleDB with sequential `select` and jest-tracked
 * `insert` / `update` / `delete` chains.
 */
export function createMockDb(
  selectResults: unknown[][],
  options: MockDbOptions = {},
) {
  const defaultRows =
    options.defaultRow !== undefined ? [options.defaultRow] : [];
  const defaultDeleteRows = options.defaultDeleteRows ?? [];

  const insertReturning = jest.fn().mockResolvedValue(defaultRows);
  const insertOnConflict = jest
    .fn()
    .mockReturnValue({ returning: insertReturning });
  const insertValues = jest.fn().mockReturnValue({
    returning: insertReturning,
    onConflictDoNothing: insertOnConflict,
  });

  const updateReturning = jest.fn().mockResolvedValue(defaultRows);
  const updateWhere = jest
    .fn()
    .mockReturnValue(
      Object.assign(Promise.resolve(defaultRows), { returning: updateReturning }),
    );
  const updateSet = jest.fn().mockReturnValue({ where: updateWhere });

  const deleteReturning = jest.fn().mockResolvedValue(defaultDeleteRows);
  const deleteWhere = jest.fn().mockReturnValue(
    Object.assign(Promise.resolve(defaultDeleteRows), {
      returning: deleteReturning,
    }),
  );

  const { select, whereCalls, selectFields, orderCalls } = selectSequence(
    selectResults,
    options,
  );

  return {
    db: {
      select,
      insert: jest.fn().mockReturnValue({ values: insertValues }),
      update: jest.fn().mockReturnValue({ set: updateSet }),
      delete: jest.fn().mockReturnValue({ where: deleteWhere }),
    },
    insertValues,
    insertReturning,
    updateSet,
    updateReturning,
    updateWhere,
    deleteWhere,
    deleteReturning,
    whereCalls,
    selectFields,
    orderCalls,
  };
}

/**
 * Builds a minimal mock DrizzleDB for `SessionAuthMiddleware` that matches
 * session rows by SHA-256 token hash in the `where` condition AST.
 */
export function createSessionLookupDb(
  rowsByHash: Map<string, Record<string, unknown>>,
) {
  const findHash = (condition: unknown): string | null => {
    const texts: string[] = [];
    const seen = new Set<unknown>();
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      for (const value of Object.values(node as Record<string, unknown>)) {
        if (typeof value === 'string') texts.push(value);
        else walk(value);
      }
    };
    walk(condition);
    const text = texts.join('|');
    for (const hash of rowsByHash.keys()) {
      if (text.includes(hash)) return hash;
    }
    return null;
  };

  return {
    select() {
      let found: Record<string, unknown> | undefined;
      const builder = {
        from: () => builder,
        innerJoin: () => builder,
        leftJoin: () => builder,
        where: (condition: unknown) => {
          const hash = findHash(condition);
          found = hash ? rowsByHash.get(hash) : undefined;
          return builder;
        },
        limit: () => Promise.resolve(found ? [found] : []),
      };
      return builder;
    },
  };
}
