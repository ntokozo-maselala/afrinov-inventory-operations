// Quality files (ADR-051 to ADR-056): sent to the server as the file itself,
// not as JSON, with its name in the X-File-Name header, and downloaded back as
// they were filed. The server reads the type from the file's first bytes.
//
// They go through the client's own rules: an upload waits as long as any
// other change and, if it times out or the connection drops, is
// OUTCOME_UNKNOWN (the server may have kept it: check before sending it
// again); a download is abandoned as a read is. Error messages pass the
// client's check, so no raw server text reaches the screen.
import { MUTATION_TIMEOUT_MS, REQUEST_TIMEOUT_MS, getToken, networkError, parseErrorBody, type ApiError } from './client';
import { errorMessage, triggerDownload } from './exportReport';

/** As the server takes it; the rest of the API takes 1 MB. */
export const QUALITY_FILE_LIMIT = 10 * 1024 * 1024;

export interface QualityFileInfo { id: string; fileName: string; contentType: string; size: number; uploadedAt: string }

const auth = (): Record<string, string> => {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/** Over 10 MB, or not a PDF, JPEG or PNG by its name or type, is refused here, before it is sent. */
function checkFile(file: File, tooBig: string) {
  if (file.size > QUALITY_FILE_LIMIT) throw apiError('VALIDATION_ERROR', `${file.name} ${tooBig}`);
  if (!/\.(pdf|jpe?g|png)$/i.test(file.name) && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
    throw apiError('VALIDATION_ERROR', `${file.name} is not a PDF, JPEG or PNG.`);
  }
}

/** Posts the file to the path and answers with what the server returns. */
async function sendFile<T>(path: string, file: File, tooBig: string): Promise<T> {
  checkFile(file, tooBig);
  const body = new Uint8Array(await file.arrayBuffer());
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), ...auth() },
      body,
      signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
    });
  } catch (err) {
    throw networkError(err, 'POST');
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    if (res.status === 413) throw apiError('VALIDATION_ERROR', `${file.name} is larger than 10 MB.`);
    throw parseErrorBody(data, res.status, res.headers.get('x-request-id'));
  }
  return data as T;
}

/** Fetches a file the API serves, as it is: to be shown, or saved. */
export async function fetchFrom(path: string): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { headers: auth(), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err) {
    throw new Error(networkError(err, 'GET').message);
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.blob();
}

/** Downloads a file the API serves (a printed form, a signed copy, a pack), under the name given. */
export async function downloadFrom(path: string, fileName: string): Promise<void> {
  triggerDownload(await fetchFrom(path), fileName);
}

function apiError(code: string, message: string): ApiError {
  return { code, message };
}

/** Adds the file to the record. */
export function uploadQualityFile(recordId: string, file: File): Promise<QualityFileInfo> {
  return sendFile(`/quality-records/${encodeURIComponent(recordId)}/files`, file, 'is larger than 10 MB. Attach a smaller copy.');
}

/** A record's file as it was filed, to be shown before anyone saves it. */
export const fetchQualityFile = (fileId: string): Promise<Blob> => fetchFrom(`/quality-files/${encodeURIComponent(fileId)}`);

/** Downloads the file as it was filed, under its own name. */
export function downloadQualityFile(fileId: string, fileName: string): Promise<void> {
  return downloadFrom(`/quality-files/${encodeURIComponent(fileId)}`, fileName);
}

/** Downloads a version of a project's data pack (ADR-052). */
export function downloadDataPack(packId: string, fileName: string): Promise<void> {
  return downloadFrom(`/data-packs/${encodeURIComponent(packId)}/pdf`, fileName);
}

/** Uploads the signed, stamped scan of a printed data pack index, which signs it (ADR-053). */
export function uploadSignedIndex<T>(indexId: string, file: File): Promise<T> {
  return sendFile(`/data-pack-indexes/${encodeURIComponent(indexId)}/signed-copy`, file, 'is larger than 10 MB. Scan it at a lower resolution.');
}

/** Uploads the signed, stamped copy of a form printed from the system: a COC, inspection report or concession (ADR-054). */
export function uploadRecordSignedCopy(recordId: string, file: File): Promise<QualityFileInfo> {
  return sendFile(`/quality-records/${encodeURIComponent(recordId)}/signed-copy`, file, 'is larger than 10 MB. Scan it at a lower resolution.');
}

/** Uploads the plan in force signed on paper and stamped, once every step is signed (ADR-056); a second upload replaces the first. */
export function uploadPlanSignedCopy<T>(planId: string, file: File): Promise<T> {
  return sendFile(`/quality-plans/${encodeURIComponent(planId)}/signed-copy`, file, 'is larger than 10 MB. Scan it at a lower resolution.');
}
