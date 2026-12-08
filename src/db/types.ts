export type SqlParam = string | number | boolean | null;

export interface DbStatement {
  sql: string;
  params?: SqlParam[];
}

export interface DbExecuteResult {
  rowsAffected: number;
  lastInsertRowid: number;
}

export interface DbInfo {
  engine: 'rusqlite-bundled' | 'sqlite-wasm-opfs-sahpool' | 'sqlite-wasm-memory';
  persistence: 'file' | 'opfs-sahpool' | 'memory';
  location: string;
  sqliteVersion: string;
  warning?: string;
}

export interface DbAdapter {
  init(): Promise<DbInfo>;
  select<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  execute(sql: string, params?: SqlParam[]): Promise<DbExecuteResult>;
  batch(statements: DbStatement[]): Promise<void>;
  execScript(sql: string): Promise<void>;
}
