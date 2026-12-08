import type { DbAdapter, DbExecuteResult, DbInfo, DbStatement, SqlParam } from './types';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

export function createWebDb(): DbAdapter {
  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, PendingCall>();

  function getWorker(): Worker {
    if (!worker) {
      worker = new Worker(new URL('./webDb.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        const call = pending.get(msg.id);
        if (!call) return;
        pending.delete(msg.id);
        if (msg.ok) {
          call.resolve(msg.result);
        } else {
          call.reject(new Error(msg.error));
        }
      };
      worker.onerror = (event: ErrorEvent) => {
        const err = new Error(event.message || 'SQLite WASM worker crashed');
        for (const call of pending.values()) {
          call.reject(err);
        }
        pending.clear();
      };
    }
    return worker;
  }

  function callWorker<T>(payload: Record<string, unknown>): Promise<T> {
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
      });
      getWorker().postMessage({ id, ...payload });
    });
  }

  return {
    async init(): Promise<DbInfo> {
      return await callWorker<DbInfo>({ op: 'init' });
    },

    async select<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      return await callWorker<T[]>({ op: 'select', sql, params });
    },

    async execute(sql: string, params: SqlParam[] = []): Promise<DbExecuteResult> {
      return await callWorker<DbExecuteResult>({ op: 'execute', sql, params });
    },

    async batch(statements: DbStatement[]): Promise<void> {
      if (statements.length === 0) return;
      await callWorker<null>({ op: 'batch', statements });
    },

    async execScript(sql: string): Promise<void> {
      await callWorker<null>({ op: 'execScript', sql });
    },
  };
}
