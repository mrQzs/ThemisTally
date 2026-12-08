import {openSqlite as openShared, configureSqlite as configureShared, SqliteRuntimeError} from '@themis/base/sqlite';
import type {Database, SqliteOptions} from '@themis/base/sqlite';
import {QuizsError} from '@themis/quizs-contracts';
export type {Database};

function translated(error: unknown): never {
  if (error instanceof SqliteRuntimeError) throw new QuizsError('RUNTIME_UNSUPPORTED', error.message, 2);
  throw error;
}
export function openSqlite(filename: string, options: SqliteOptions = {}): Database.Database {
  try { return openShared(filename, options); } catch (error) { return translated(error); }
}
export function configureSqlite(db: Database.Database, filename: string): void {
  try { configureShared(db, filename); } catch (error) { translated(error); }
}
