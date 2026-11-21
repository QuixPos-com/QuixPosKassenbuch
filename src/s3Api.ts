import { invoke, isTauri } from '@tauri-apps/api/core';
import type { S3ListResponse, S3ObjectContent, S3QrCredentials } from './types';

function hasTauriIpc(): boolean {
  return (
    isTauri() ||
    (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window)
  );
}

function ensureTauriRuntime(): void {
  if (!hasTauriIpc()) {
    const err = new Error(
      'Tauri-IPC ist in diesem Fenster nicht aktiv (wahrscheinlich im Webbrowser unter localhost:1420 geöffnet). Bitte nutzen Sie das Desktop-Fenster von QuixPosKassenbuch.',
    );
    console.error('[QuixPosKassenbuch/s3Api] Tauri runtime missing:', err);
    throw err;
  }
}

export async function listS3Objects(credentials: S3QrCredentials): Promise<S3ListResponse> {
  ensureTauriRuntime();
  try {
    return await invoke<S3ListResponse>('s3_list_objects', { credentials });
  } catch (error) {
    console.error('[QuixPosKassenbuch/s3Api] s3_list_objects failed:', error);
    throw new Error(typeof error === 'string' ? error : String(error));
  }
}

export async function getS3Object(
  credentials: S3QrCredentials,
  key: string,
): Promise<S3ObjectContent> {
  ensureTauriRuntime();
  try {
    return await invoke<S3ObjectContent>('s3_get_object', { credentials, key });
  } catch (error) {
    console.error(`[QuixPosKassenbuch/s3Api] s3_get_object(${key}) failed:`, error);
    throw new Error(typeof error === 'string' ? error : String(error));
  }
}
