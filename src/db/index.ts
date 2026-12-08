import { hasTauriIpc } from '../s3Api';
import { runMigrations } from './schema';
import type { DbAdapter, DbInfo } from './types';

export * from './types';
export * from './schema';
export * from './indexer';
export * from './repository';
export * from './analytics';

export interface InitializedDb {
  db: DbAdapter;
  info: DbInfo;
}

let initPromise: Promise<InitializedDb> | null = null;

export function getDatabase(): Promise<InitializedDb> {
  if (!initPromise) {
    initPromise = (async () => {
      const db: DbAdapter = hasTauriIpc()
        ? (await import('./tauriDb')).createTauriDb()
        : (await import('./webDb')).createWebDb();
      const info = await db.init();
      await runMigrations(db);
      return { db, info };
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}
