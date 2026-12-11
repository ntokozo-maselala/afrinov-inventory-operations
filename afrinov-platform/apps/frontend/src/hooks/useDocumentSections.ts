// The data pack's sections (ADR-079): one list for every project, kept on the
// server, read by the record form, the index editor and the records' labels.
import { useApi } from './useApi';
import type { DocumentSectionRow } from '../lib/qualityRecords';

export function useDocumentSections(enabled = true) {
  const res = useApi<DocumentSectionRow[]>(enabled ? '/quality-document-sections' : null);
  const all = res.data ?? [];
  const byCode = new Map(all.map((s) => [s.code, s]));
  return {
    ...res,
    all,
    /** The sections offered for a new choice: retired ones stay only where they are already named. */
    active: all.filter((s) => s.active),
    /** A section's name; a code not on the list (not loaded yet) is shown as it is. */
    labelOf: (code: string | null | undefined) => (code ? byCode.get(code)?.label ?? code : ''),
  };
}
