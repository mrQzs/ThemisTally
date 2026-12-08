// Minimal bun:sqlite type declarations so @themis/base/sqlite typechecks without bun-types.
declare module "bun:sqlite" {
  export interface RunResult {
    changes: number;
    lastInsertRowid: number | bigint;
  }
  export interface BunStatement {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): RunResult;
    iterate(...params: unknown[]): IterableIterator<unknown>;
    finalize(): void;
  }
  export interface BunTransaction<F extends (...args: never[]) => unknown> {
    (...args: Parameters<F>): ReturnType<F>;
    default(...args: Parameters<F>): ReturnType<F>;
    deferred(...args: Parameters<F>): ReturnType<F>;
    immediate(...args: Parameters<F>): ReturnType<F>;
    exclusive(...args: Parameters<F>): ReturnType<F>;
  }
  export class Database {
    constructor(
      filename?: string,
      options?:
        | number
        | {
            readonly?: boolean;
            create?: boolean;
            readwrite?: boolean;
            safeIntegers?: boolean;
            strict?: boolean;
          },
    );
    prepare(sql: string): BunStatement;
    query(sql: string): BunStatement;
    exec(sql: string): this;
    run(sql: string, ...params: unknown[]): RunResult;
    transaction<F extends (...args: never[]) => unknown>(fn: F): BunTransaction<F>;
    clearQueryCache(): void;
    close(throwOnError?: boolean): void;
  }
}
