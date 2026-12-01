// A quality record's files (ADR-050): sent to the server as the file itself,
// not as JSON, with its name in the X-File-Name header, and downloaded back as
// it was filed. The server reads the type from the file's first bytes.
import { getToken, type ApiError } from './client';
import { errorMessage, triggerDownload } from './exportReport';

/** As the server takes it; the rest of the API takes 1 MB. */
export const QUALITY_FILE_LIMIT = 10 * 1024 * 1024;

export interface QualityFileInfo { id: string; fileName: string; contentType: string; size: number; uploadedAt: string }

/** Adds the file to the record. Over 10 MB, or not a PDF, JPEG or PNG by its name or type, is refused here, before it is sent. */
export async function uploadQualityFile(recordId: string, file: File): Promise<QualityFileInfo> {
  if (file.size > QUALITY_FILE_LIMIT) throw apiError('VALIDATION_ERROR', `${file.name} is larger than 10 MB. Attach a smaller copy.`);
  if (!/\.(pdf|jpe?g|png)$/i.test(file.name) && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
    throw apiError('VALIDATION_ERROR', `${file.name} is not a PDF, JPEG or PNG.`);
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/quality-records/${encodeURIComponent(recordId)}/files`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: data,
    });
  } catch {
    throw apiError('NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }
  const body = (await res.json().catch(() => null)) as (QualityFileInfo & { error?: ApiError }) | null;
  if (!res.ok) throw body?.error ?? apiError('INTERNAL_ERROR', res.status === 413 ? 'The file is larger than 10 MB.' : `Upload failed (${res.status})`);
  return body as QualityFileInfo;
}

/** Downloads the file as it was filed, under its own name. */
export async function downloadQualityFile(fileId: string, fileName: string): Promise<void> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/quality-files/${encodeURIComponent(fileId)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new Error('Unable to reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  triggerDownload(await res.blob(), fileName);
}

function apiError(code: string, message: string): ApiError {
  return { code, message };
}

/** Downloads a version of a project's data pack (ADR-051). */
export async function downloadDataPack(packId: string, fileName: string): Promise<void> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/data-packs/${encodeURIComponent(packId)}/pdf`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new Error('Unable to reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  triggerDownload(await res.blob(), fileName);
}

/** Downloads a file the API serves (a printed index, a signed copy), under the name given. */
export async function downloadFrom(path: string, fileName: string): Promise<void> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new Error('Unable to reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  triggerDownload(await res.blob(), fileName);
}

/** Uploads the signed, stamped scan of a printed data pack index, which signs it (ADR-052). */
export async function uploadSignedIndex<T>(indexId: string, file: File): Promise<T> {
  if (file.size > QUALITY_FILE_LIMIT) throw apiError('VALIDATION_ERROR', `${file.name} is larger than 10 MB. Scan it at a lower resolution.`);
  if (!/\.(pdf|jpe?g|png)$/i.test(file.name) && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
    throw apiError('VALIDATION_ERROR', `${file.name} is not a PDF, JPEG or PNG.`);
  }
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/data-pack-indexes/${encodeURIComponent(indexId)}/signed-copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: new Uint8Array(await file.arrayBuffer()),
    });
  } catch {
    throw apiError('NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: ApiError }) | null;
  if (!res.ok) throw body?.error ?? apiError('INTERNAL_ERROR', res.status === 413 ? 'The file is larger than 10 MB.' : `Upload failed (${res.status})`);
  return body as T;
}

/** Uploads the signed, stamped copy of a COC or inspection report printed from the system (ADR-053). */
export async function uploadRecordSignedCopy(recordId: string, file: File): Promise<QualityFileInfo> {
  if (file.size > QUALITY_FILE_LIMIT) throw apiError('VALIDATION_ERROR', `${file.name} is larger than 10 MB. Scan it at a lower resolution.`);
  if (!/\.(pdf|jpe?g|png)$/i.test(file.name) && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
    throw apiError('VALIDATION_ERROR', `${file.name} is not a PDF, JPEG or PNG.`);
  }
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/quality-records/${encodeURIComponent(recordId)}/signed-copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: new Uint8Array(await file.arrayBuffer()),
    });
  } catch {
    throw apiError('NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }
  const body = (await res.json().catch(() => null)) as (QualityFileInfo & { error?: ApiError }) | null;
  if (!res.ok) throw body?.error ?? apiError('INTERNAL_ERROR', res.status === 413 ? 'The file is larger than 10 MB.' : `Upload failed (${res.status})`);
  return body as QualityFileInfo;
}

/** Uploads the plan in force signed on paper and stamped, once every step is signed (ADR-055); a second upload replaces the first. */
export async function uploadPlanSignedCopy<T>(planId: string, file: File): Promise<T> {
  if (file.size > QUALITY_FILE_LIMIT) throw apiError('VALIDATION_ERROR', `${file.name} is larger than 10 MB. Scan it at a lower resolution.`);
  if (!/\.(pdf|jpe?g|png)$/i.test(file.name) && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
    throw apiError('VALIDATION_ERROR', `${file.name} is not a PDF, JPEG or PNG.`);
  }
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/quality-plans/${encodeURIComponent(planId)}/signed-copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: new Uint8Array(await file.arrayBuffer()),
    });
  } catch {
    throw apiError('NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: ApiError }) | null;
  if (!res.ok) throw body?.error ?? apiError('INTERNAL_ERROR', res.status === 413 ? 'The file is larger than 10 MB.' : `Upload failed (${res.status})`);
  return body as T;
}
