import { Database as BunDatabase, type BunStatement, type RunResult } from "bun:sqlite";

export class SqliteRuntimeError extends Error {}

export interface DatabaseOptions {
  readonly readonly?: boolean;
  readonly fileMustExist?: boolean;
  readonly timeout?: number;
}

export interface SqliteOptions extends DatabaseOptions {
  readonly configure?: boolean;
}

export interface PragmaOptions {
  readonly simple?: boolean;
}

export interface BackupProgress {
  readonly totalPages: number;
  readonly remainingPages: number;
}

export interface BackupOptions {
  readonly progress?: (info: BackupProgress) => number;
}

export interface Statement {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): RunResult;
  iterate(...params: unknown[]): IterableIterator<unknown>;
  finalize(): void;
}

export interface TransactionFunction<F extends (...args: never[]) => unknown> {
  (...args: Parameters<F>): ReturnType<F>;
  default(...args: Parameters<F>): ReturnType<F>;
  deferred(...args: Parameters<F>): ReturnType<F>;
  immediate(...args: Parameters<F>): ReturnType<F>;
  exclusive(...args: Parameters<F>): ReturnType<F>;
}

class StatementWrapper implements Statement {
  readonly #stmt: BunStatement;

  constructor(stmt: BunStatement) {
    this.#stmt = stmt;
  }

  get(...params: unknown[]): unknown {
    const row = this.#stmt.get(...params);
    return row === null ? undefined : row;
  }

  all(...params: unknown[]): unknown[] {
    return this.#stmt.all(...params);
  }

  run(...params: unknown[]): RunResult {
    return this.#stmt.run(...params);
  }

  iterate(...params: unknown[]): IterableIterator<unknown> {
    return this.#stmt.iterate(...params);
  }

  finalize(): void {
    this.#stmt.finalize();
  }
}

export class Database {
  readonly #db: BunDatabase;
  #open = true;

  constructor(filename: string, options: DatabaseOptions = {}) {
    const bunOptions = options.readonly
      ? { readonly: true }
      : options.fileMustExist
        ? { readwrite: true, create: false }
        : { readwrite: true, create: true };
    this.#db = new BunDatabase(filename, bunOptions);
    if (options.timeout !== undefined) {
      if (!Number.isFinite(options.timeout) || options.timeout < 0) {
        this.close();
        throw new RangeError("Invalid SQLite busy timeout");
      }
      this.#db.exec(`PRAGMA busy_timeout = ${Math.trunc(options.timeout)}`);
    }
  }

  get open(): boolean {
    return this.#open;
  }

  prepare(sql: string): Statement {
    return new StatementWrapper(this.#db.prepare(sql));
  }

  exec(sql: string): this {
    this.#db.exec(sql);
    return this;
  }

  pragma(clause: string, options?: PragmaOptions): unknown {
    const stmt = this.#db.prepare(`PRAGMA ${clause}`);
    try {
      const rows = stmt.all() as Record<string, unknown>[];
      if (options?.simple) {
        const first = rows[0];
        if (first === undefined) return undefined;
        const keys = Object.keys(first);
        const firstKey = keys[0];
        return firstKey === undefined ? undefined : first[firstKey];
      }
      return rows;
    } finally {
      stmt.finalize();
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  transaction<F extends (...args: any[]) => any>(fn: F): TransactionFunction<F> {
    const tx = this.#db.transaction(fn as (...args: never[]) => unknown);
    const wrapped = ((...args: Parameters<F>): ReturnType<F> => tx(...(args as unknown as never[])) as ReturnType<F>) as TransactionFunction<F>;
    wrapped.default = (...args: Parameters<F>) => tx.default(...(args as unknown as never[])) as ReturnType<F>;
    wrapped.deferred = (...args: Parameters<F>) => tx.deferred(...(args as unknown as never[])) as ReturnType<F>;
    wrapped.immediate = (...args: Parameters<F>) => tx.immediate(...(args as unknown as never[])) as ReturnType<F>;
    wrapped.exclusive = (...args: Parameters<F>) => tx.exclusive(...(args as unknown as never[])) as ReturnType<F>;
    return wrapped;
  }

  /**
   * Produces an atomic, self-contained SQLite snapshot at `destinationFile` via `VACUUM INTO`.
   *
   * Unlike SQLite's incremental `sqlite3_backup_step`, `VACUUM INTO` executes atomically as a
   * single-step snapshot transaction (including committed WAL state) and does not copy pages
   * incrementally. Accordingly, `options.progress` is invoked with single-step completion metadata:
   * once before `VACUUM INTO` with `{ totalPages, remainingPages: totalPages }` (enabling budget,
   * cancellation, and concurrent-commit hooks) and once after completion with
   * `{ totalPages, remainingPages: 0 }`; any numeric step hint returned by the callback is ignored.
   */
  async backup(destinationFile: string, options?: BackupOptions): Promise<BackupProgress> {
    const rawTotal = this.pragma("page_count", { simple: true });
    const totalPages = typeof rawTotal === "number" ? rawTotal : typeof rawTotal === "bigint" ? Number(rawTotal) : 0;
    options?.progress?.({ totalPages, remainingPages: totalPages });
    this.#db.prepare("VACUUM INTO ?").run(destinationFile);
    const done: BackupProgress = { totalPages, remainingPages: 0 };
    options?.progress?.(done);
    return done;
  }

  close(): void {
    if (!this.#open) return;
    this.#open = false;
    this.#db.clearQueryCache();
    this.#db.close(true);
  }
}

export declare namespace Database {
  export type Database = InstanceType<typeof SqliteDatabaseClass>;
  export type Options = DatabaseOptions;
  export type Statement = import("./sqlite.ts").Statement;
  export type RunResult = import("bun:sqlite").RunResult;
}

const SqliteDatabaseClass = Database;

export function configureSqlite(db: Database, filename: string): void {
  const journal = db.pragma("journal_mode = WAL", { simple: true });
  if (journal !== "wal" && !(filename === ":memory:" && journal === "memory")) {
    throw new SqliteRuntimeError("SQLite WAL could not be enabled");
  }
  db.pragma("synchronous = FULL");
  db.pragma("foreign_keys = ON");
  if (db.pragma("synchronous", { simple: true }) !== 2 || db.pragma("foreign_keys", { simple: true }) !== 1) {
    throw new SqliteRuntimeError("SQLite durability policy could not be enabled");
  }
}

/** Shared connection policy. Session schema and task transactions belong to the caller. */
export function openSqlite(filename: string, options: SqliteOptions = {}): Database {
  const { configure = true, ...databaseOptions } = options;
  const db = new Database(filename, databaseOptions);
  try {
    const row = db.prepare("SELECT sqlite_version() v").get() as { v: string } | undefined;
    const version = row?.v ?? "";
    const parts = version.split(".").map(Number);
    if (!/^\d+\.\d+\.\d+$/.test(version) || (parts[0] ?? 0) * 1e6 + (parts[1] ?? 0) * 1e3 + (parts[2] ?? 0) < 3051003) {
      throw new SqliteRuntimeError("SQLite >= 3.51.3 required");
    }
    if (options.timeout === undefined) {
      db.pragma("busy_timeout = 5000");
    }
    if (configure && !options.readonly) configureSqlite(db, filename);
    return db;
  } catch (error) {
    if (db.open) db.close();
    throw error;
  }
}
