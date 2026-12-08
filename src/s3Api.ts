import { invoke, isTauri } from '@tauri-apps/api/core';
import { getS3ObjectWeb, listS3ObjectsWeb } from './s3WebClient';
import type { S3ListResponse, S3ObjectContent, S3QrCredentials } from './types';

export function hasTauriIpc(): boolean {
  return (
    isTauri() ||
    (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window)
  );
}

export async function listS3Objects(credentials: S3QrCredentials): Promise<S3ListResponse> {
  if (!hasTauriIpc()) {
    try {
      return await listS3ObjectsWeb(credentials);
    } catch (error) {
      console.error('[QuixPosKassenbuch/s3Api] web listS3Objects failed:', error);
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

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
  if (!hasTauriIpc()) {
    try {
      return await getS3ObjectWeb(credentials, key);
    } catch (error) {
      console.error(`[QuixPosKassenbuch/s3Api] web getS3Object(${key}) failed:`, error);
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  try {
    return await invoke<S3ObjectContent>('s3_get_object', { credentials, key });
  } catch (error) {
    console.error(`[QuixPosKassenbuch/s3Api] s3_get_object(${key}) failed:`, error);
    throw new Error(typeof error === 'string' ? error : String(error));
  }
}
