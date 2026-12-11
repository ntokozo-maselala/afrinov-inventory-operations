// A new record put aside while its filer adds an item to the data pack index
// (ADR-081): the form's entries, its files among them, held in memory for the
// trip to the index editor and back. Never written to the browser's storage, so
// a file, or what was typed, goes no further than this tab, and a reload drops it.

export interface RecordDraft {
  kind: string;
  stepId: string;
  title: string;
  revision: string;
  fields: Record<string, string>;
  /** What is ticked: an NCR's sources, a concession's changes and what it affects. */
  lists?: Record<string, string[]>;
  files: File[];
}

let held: { projectNumber: string; draft: RecordDraft } | null = null;

/** Puts a record aside for this project, replacing any held before. */
export function holdRecordDraft(projectNumber: string, draft: RecordDraft): void {
  held = { projectNumber, draft };
}

/** The record put aside for this project, given once: taking it clears it. */
export function takeRecordDraft(projectNumber: string): RecordDraft | null {
  if (!held || held.projectNumber !== projectNumber) return null;
  const { draft } = held;
  held = null;
  return draft;
}

/** Where the index editor opens to add an item for a record, and where it goes back to. */
export const addItemPath = (projectNumber: string) => `/quality/${encodeURIComponent(projectNumber)}/data-pack/index/edit?add=1&from=record`;
export const resumePath = (projectNumber: string, itemKey?: string | null) =>
  `/quality/${encodeURIComponent(projectNumber)}/records/new?resume=1${itemKey ? `&item=${encodeURIComponent(itemKey)}` : ''}`;
