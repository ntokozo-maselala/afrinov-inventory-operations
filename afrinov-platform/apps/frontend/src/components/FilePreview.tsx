import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { Skeleton } from './Skeleton';
import { ErrorState } from './EmptyState';
import { triggerDownload } from '../api/exportReport';

/** What can be shown: the types a quality file may be (the server types each from its first bytes). */
const SHOWN = ['application/pdf', 'image/jpeg', 'image/png'] as const;
type Shown = (typeof SHOWN)[number];

/**
 * The browser's own PDF toolbar is hidden (Chromium and Edge read this; Firefox ignores it): it carries the
 * browser's extras, an AI summary and a cloud drive, which have no place here. Download and Print are the dialog's.
 */
export const PDF_VIEW = '#toolbar=0&navpanes=0&view=FitH';

/** The file's type, as served, else from its name; null for anything else, which is never shown. */
export function shownType(served: string, fileName: string): Shown | null {
  const t = served.split(';')[0]!.trim().toLowerCase();
  if ((SHOWN as readonly string[]).includes(t)) return t as Shown;
  if (/\.pdf$/i.test(fileName)) return 'application/pdf';
  if (/\.jpe?g$/i.test(fileName)) return 'image/jpeg';
  if (/\.png$/i.test(fileName)) return 'image/png';
  return null;
}

/**
 * A file shown before it is saved, as a mail client shows an attachment: a PDF in the browser's own viewer
 * without its toolbar, a picture as it is, Print for a PDF, and Download to keep a copy. Fetched with the person's sign-in, then shown from memory; the
 * copy is rebuilt with a type from the list, so a file can never be shown as a page of the app.
 *
 * The app's pages carry no Content-Security-Policy today; if one is added it needs `frame-src blob:` and
 * `img-src blob:` for this. Render it keyed by the file, so each file starts afresh.
 */
export function FilePreview({ file, load, onClose }: {
  /** Its name, or what to call it until loading names it (a record's single file, found as it loads). */
  file: { fileName: string };
  load: () => Promise<Blob | { blob: Blob; fileName: string }>;
  onClose: () => void;
}) {
  const [state, setState] = useState<{ blob: Blob; url: string | null; type: Shown | null; fileName: string } | { error: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const name = state && 'fileName' in state ? state.fileName : file.fileName;
  useEffect(() => {
    let live = true;
    let url: string | null = null;
    load().then((loaded) => {
      if (!live) return;
      const got = loaded instanceof Blob ? loaded : loaded.blob;
      const fileName = loaded instanceof Blob ? file.fileName : loaded.fileName;
      const type = shownType(got.type, fileName);
      // Not a type that can be shown: offered to download only.
      const blob = type ? new Blob([got], { type }) : got;
      url = type ? URL.createObjectURL(blob) : null;
      setState({ blob, url, type, fileName });
    }).catch((err: unknown) => { if (live) setState({ error: err }); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
    // load is given anew on each render; a retry is what starts another fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const ready = state && 'blob' in state ? state : null;
  const frame = useRef<HTMLIFrameElement>(null);
  const pdf = !!ready?.url && ready.type === 'application/pdf';
  return (
    <Modal
      open onClose={onClose} size="xl" title={name}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Close</Button>
        {pdf && <Button variant="secondary" onClick={() => { if (ready?.url) printPdf(frame.current, ready.url); }}>Print</Button>}
        <Button
          variant="primary" disabled={!ready}
          onClick={() => { if (ready) triggerDownload(ready.blob, name); }}
        >Download</Button>
      </>}
    >
      {!state && <Skeleton h={480} />}
      {state && 'error' in state && <ErrorState error={state.error} onRetry={() => { setState(null); setAttempt((n) => n + 1); }} />}
      {ready && !ready.url && <p className="text-sm text-surface-600">This file can&apos;t be shown here: download it to open it.</p>}
      {ready?.url && pdf && (
        <iframe ref={frame} src={`${ready.url}${PDF_VIEW}`} title={`${name}, shown`} className="w-full h-[70vh] rounded border border-surface-200 bg-surface-50" />
      )}
      {ready?.url && !pdf && (
        <img src={ready.url} alt={name} className="max-w-full max-h-[70vh] mx-auto object-contain" />
      )}
    </Modal>
  );
}

/**
 * Prints the PDF shown in the frame. A browser that downloads PDFs instead of showing them leaves the frame on a page
 * it won't let us print (a cross-origin SecurityError): then the PDF opens in a tab of its own, where the browser
 * prints it, or saves it, its own way.
 */
export function printPdf(frame: HTMLIFrameElement | null, url: string): void {
  try {
    const win = frame?.contentWindow;
    if (!win) throw new Error('no frame');
    win.print();
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}
