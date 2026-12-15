/**
 * Serializes queries inside one interactive transaction.
 *
 * Root cause (2026-12-15): Prisma 7.10's query interpreter loads nested relations of one query in parallel
 * (`Array.map` in client-engine-runtime) and, inside an interactive transaction, all of them go to the same pg
 * connection. pg 8 queues them, but warns ("Calling client.query() when the client is already executing a query
 * is deprecated") and pg 9 will reject it. A transaction is a single connection, so running its statements one
 * after another changes no semantics; it only removes the unsupported overlap.
 */
interface Query {
  sql: string;
}
interface TxLike {
  queryRaw(q: Query): Promise<unknown>;
  executeRaw(q: Query): Promise<number>;
}
interface AdapterLike {
  startTransaction(isolationLevel?: unknown): Promise<TxLike>;
}
interface FactoryLike {
  connect(): Promise<AdapterLike>;
}

/** Wraps one transaction so each call starts only after the previous one finished (success or failure). */
export function serializeTransaction<T extends TxLike>(tx: T): T {
  let tail: Promise<unknown> = Promise.resolve();
  const run = <R>(fn: () => Promise<R>): Promise<R> => {
    const next = tail.then(fn, fn);
    tail = next.catch(() => undefined);
    return next;
  };
  const queryRaw = tx.queryRaw.bind(tx);
  const executeRaw = tx.executeRaw.bind(tx);
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === "queryRaw") return (q: Query) => run(() => queryRaw(q));
      if (prop === "executeRaw") return (q: Query) => run(() => executeRaw(q));
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === "function"
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/** Wraps a Prisma driver-adapter factory (e.g. PrismaPg) so every transaction it starts is serialized. */
export function withSerializedTransactions<F extends FactoryLike>(factory: F): F {
  const connect = factory.connect.bind(factory);
  return new Proxy(factory, {
    get(target, prop, receiver) {
      if (prop === "connect") {
        return async () => {
          const adapter = await connect();
          const start = adapter.startTransaction.bind(adapter);
          return new Proxy(adapter, {
            get(a, p, r) {
              if (p === "startTransaction") {
                return async (level?: unknown) => serializeTransaction(await start(level));
              }
              const v: unknown = Reflect.get(a, p, r);
              return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(a) : v;
            },
          });
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === "function"
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
