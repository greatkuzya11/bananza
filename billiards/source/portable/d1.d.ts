// Storage operations shared by the hosted room handler and the local SQLite adapter.
interface D1Database {
  prepare(query: string): {
    bind(...values: (string | number | null)[]): {
      first<T>(): T | null | Promise<T | null>;
      run(): { meta: { changes: number } } | Promise<{ meta: { changes: number } }>;
    };
  };
}
