/// <reference lib="webworker" />

import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import sqlite3WasmUrl from '@sqlite.org/sqlite-wasm/sqlite3.wasm?url';
import type { DbExecuteResult, DbInfo, DbStatement, SqlParam } from './types';

type WorkerRequest =
  | { id: number; op: 'init' }
  | { id: number; op: 'select'; sql: string; params: SqlParam[] }
  | { id: number; op: 'execute'; sql: string; params: SqlParam[] }
  | { id: number; op: 'batch'; statements: DbStatement[] }
  | { id: number; op: 'execScript'; sql: string };

type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

const DB_FILENAME = '/kassenbuch.sqlite3';
const SAH_POOL_DIR = '/quixpos-kassenbuch-sqlite';

let sqlite3: Sqlite3Static | null = null;
let db: Database | null = null;
let dbInfo: DbInfo | null = null;

function toBindable(params: SqlParam[]): (string | number | null)[] {
  return params.map((p) => {
    if (p === null || p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

async function ensureOpen(): Promise<DbInfo> {
  if (db && dbInfo) return dbInfo;

  const initWithOpts = sqlite3InitModule as unknown as (opts?: {
    locateFile?: (file: string) => string;
    print?: (...args: unknown[]) => void;
    printErr?: (...args: unknown[]) => void;
  }) => Promise<Sqlite3Static>;

  sqlite3 = await initWithOpts({
    locateFile: () => sqlite3WasmUrl,
    print: (...args: unknown[]) => console.debug('[sqlite-wasm]', ...args),
    printErr: (...args: unknown[]) => console.error('[sqlite-wasm]', ...args),
  });

  const sqliteVersion = sqlite3.version.libVersion;

  try {
    const poolUtil = await sqlite3.installOpfsSAHPoolVfs({
      directory: SAH_POOL_DIR,
      initialCapacity: 10,
      clearOnInit: false,
      preserveOnInitFailure: true,
    });

    db = new poolUtil.OpfsSAHPoolDb(DB_FILENAME);
    // Note: opfs-sahpool does not support WAL (no shared-memory -shm support).
    db.exec(`
      PRAGMA journal_mode = DELETE;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
    `);

    dbInfo = {
      engine: 'sqlite-wasm-opfs-sahpool',
      persistence: 'opfs-sahpool',
      location: `${SAH_POOL_DIR}${DB_FILENAME}`,
      sqliteVersion,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(
      '[QuixPosKassenbuch/webDb] opfs-sahpool unavailable, falling back to in-memory SQLite:',
      reason,
    );
    db = new sqlite3.oo1.DB(':memory:', 'c');
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
    `);
    dbInfo = {
      engine: 'sqlite-wasm-memory',
      persistence: 'memory',
      location: ':memory:',
      sqliteVersion,
      warning: `OPFS SAHPool unavailable (${reason}). Using temporary in-memory SQLite cache.`,
    };
  }

  return dbInfo;
}

function requireDb(): Database {
  if (!db) {
    throw new Error('SQLite WASM database has not been initialized');
  }
  return db;
}

function handleSelect(sql: string, params: SqlParam[]): Record<string, unknown>[] {
  const conn = requireDb();
  const bind = toBindable(params);
  return conn.selectObjects(sql, bind.length > 0 ? bind : undefined) as Record<string, unknown>[];
}

function handleExecute(sql: string, params: SqlParam[]): DbExecuteResult {
  const conn = requireDb();
  const bind = toBindable(params);
  conn.exec({
    sql,
    bind: bind.length > 0 ? bind : undefined,
  });
  const rowsAffected = conn.changes();
  const lastRow = conn.selectValue('SELECT last_insert_rowid()');
  return {
    rowsAffected,
    lastInsertRowid: typeof lastRow === 'number' ? lastRow : Number(lastRow ?? 0),
  };
}

function handleBatch(statements: DbStatement[]): void {
  if (statements.length === 0) return;
  const conn = requireDb();
  conn.transaction(() => {
    const stmtCache = new Map<string, ReturnType<Database['prepare']>>();
    try {
      for (const item of statements) {
        let stmt = stmtCache.get(item.sql);
        if (!stmt) {
          stmt = conn.prepare(item.sql);
          stmtCache.set(item.sql, stmt);
        }
        const bind = toBindable(item.params ?? []);
        if (bind.length > 0) {
          stmt.bind(bind);
        }
        stmt.stepReset();
        stmt.clearBindings();
      }
    } finally {
      for (const stmt of stmtCache.values()) {
        try {
          stmt.finalize();
        } catch {
          // ignore finalize errors on teardown
        }
      }
    }
  });
}

function handleExecScript(sql: string): void {
  const conn = requireDb();
  conn.exec(sql);
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    let result: unknown;
    switch (msg.op) {
      case 'init':
        result = await ensureOpen();
        break;
      case 'select':
        result = handleSelect(msg.sql, msg.params);
        break;
      case 'execute':
        result = handleExecute(msg.sql, msg.params);
        break;
      case 'batch':
        handleBatch(msg.statements);
        result = null;
        break;
      case 'execScript':
        handleExecScript(msg.sql);
        result = null;
        break;
    }
    const response: WorkerResponse = { id: msg.id, ok: true, result };
    self.postMessage(response);
  } catch (err) {
    const response: WorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
