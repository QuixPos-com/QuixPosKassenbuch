import { invoke } from '@tauri-apps/api/core';
import type { DbAdapter, DbExecuteResult, DbInfo, DbStatement, SqlParam } from './types';

function normalizeParams(params?: SqlParam[]): (string | number | boolean | null)[] {
  if (!params || params.length === 0) return [];
  return params.map((v) => (v === undefined ? null : v));
}

export function createTauriDb(): DbAdapter {
  return {
    async init(): Promise<DbInfo> {
      return await invoke<DbInfo>('db_init');
    },

    async select<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]> {
      return await invoke<T[]>('db_select', {
        sql,
        params: normalizeParams(params),
      });
    },

    async execute(sql: string, params?: SqlParam[]): Promise<DbExecuteResult> {
      return await invoke<DbExecuteResult>('db_execute', {
        sql,
        params: normalizeParams(params),
      });
    },

    async batch(statements: DbStatement[]): Promise<void> {
      if (statements.length === 0) return;
      await invoke<void>('db_batch', {
        statements: statements.map((s) => ({
          sql: s.sql,
          params: normalizeParams(s.params),
        })),
      });
    },

    async execScript(sql: string): Promise<void> {
      await invoke<void>('db_exec_script', { sql });
    },
  };
}
