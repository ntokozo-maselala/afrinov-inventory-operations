// The tool forms, each in a drawer on the Tools page. Check out: one person
// (and project), any number of tools, as one slip due back on one date (POST
// /tools/check-out). Check in: each open loan of one tool, how many came back
// and in what condition; a lost tool needs a note and is written off (POST
// /tools/check-in). Change due date: a later or earlier date for one loan, with a
// reason (POST /tools/loans/:id/due-date).
import { useMemo, useState } from 'react';
import { Button } from './Button';
import { Badge } from './Badge';
import { Field, Input, Select, Textarea } from './Field';
import { SearchSelect, type SearchOption } from './SearchSelect';
import { Alert } from './Alert';
import { Icon } from './Icon';
import { RecipientSelect, ProjectSelect, useIssueOptions } from './IssueFields';
import { api, type ApiError } from '../api/client';
import { useApi } from '../hooks/useApi';
import { formatDate } from '../lib/format';
import { useIdempotencyKey } from '../lib/idempotency';
import { LOAN_STATE, addDays, canComeBack, formatDay, latestDueOn, lateness, lostWriteOffStates, movedWay, outDayOf, overdueBlocks, suggestedDueOn, unitsText, useLoanTerms, withUnit } from '../lib/toolLoans';
import { today } from '../lib/dates';
import { useIsAdmin, usePermissions } from '../hooks/usePermissions';
import { lendable, type OpenLoan, type ToolRepairRow, type ToolRow } from '../api/types';
import type { HandoverSlip } from './HandoverPanel';

import { useLocationLabel } from '../hooks/useLocationLabel';
import { QuantityInput } from './QuantityInput';
import { useUnits } from '../hooks/useUnits';
import { firstLineQuantityError, parseQuantity, readQuantity } from '../lib/quantity';

const stockKey = (materialId: string, locationId: string) => `${materialId}|${locationId}`;

interface Line { key: number; stockKey: string; quantity: string }
let nextKey = 1;
const line = (key = ''): Line => ({ key: nextKey++, stockKey: key, quantity: key ? '1' : '' });

/** A loan's state and due date, as one line: "Overdue · due 4 Nov 2026, 2 days late". */
export function LoanDue({ loan }: { loan: OpenLoan }) {
  const s = LOAN_STATE[loan.state];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={s.tone}>{s.label}</Badge>
      <span className={`text-xs ${loan.overdue ? 'text-danger-600 font-medium' : 'text-surface-500'}`}>
        due {formatDay(loan.dueOn)}, {lateness(loan)}{loan.extensions.length > 0 ? ` · date changed ${loan.extensions.length === 1 ? 'once' : `${loan.extensions.length} times`}` : ''}
      </span>
    </span>
  );
}

/**
 * The tools on a check-out as its message names them: "2 each of Bearing puller set and 1 each of Spirit level",
 * each tool once however many lines it took; past three tools, how many, unit by unit (F12-2, F12-7).
 */
export function lentText(lines: ReadonlyArray<{ tool: Pick<ToolRow, 'materialId' | 'name' | 'unitOfMeasure'>; quantity: number }>): string {
  const byTool = new Map<string, { name: string; unit: string; quantity: number }>();
  for (const l of lines) {
    const t = byTool.get(l.tool.materialId) ?? { name: l.tool.name, unit: l.tool.unitOfMeasure, quantity: 0 };
    t.quantity = Math.round((t.quantity + l.quantity) * 1e4) / 1e4;
    byTool.set(l.tool.materialId, t);
  }
  const tools = [...byTool.values()];
  if (tools.length > 3) return `${tools.length} kinds of tool (${unitsText(tools)})`;
  const named = tools.map((t) => `${withUnit(t.quantity, t.unit)} of ${t.name}`);
  return named.length === 1 ? named[0]! : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
}

export function CheckOutForm({ tools, start, onCancel, onDone }: {
  tools: ToolRow[];
  /** The tool the drawer was opened from, at its first location with any in store. */
  start?: ToolRow;
  onCancel: () => void;
  /** With the slip just posted, for the hand-over step (ADR-034). */
  onDone: (summary: string, slip?: HandoverSlip) => void;
}) {
  const { recipients, projects, loading, error: optionsError } = useIssueOptions();
  const terms = useLoanTerms();
  const isAdmin = useIsAdmin();
  const [recipientId, setRecipientId] = useState('');
  const [projectNumber, setProjectNumber] = useState('');
  const [note, setNote] = useState('');
  // Empty: follow the suggested date, which moves with the project.
  const [dueOn, setDueOn] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [serverWantsReason, setServerWantsReason] = useState(false);
  // Retry-safe: a retry after a dropped connection replays the loan, never lends a second set (system audit B3).
  const idem = useIdempotencyKey('tool-check-out');
  const [lines, setLines] = useState<Line[]>(() => [line(start?.locations[0] ? stockKey(start.materialId, start.locations[0].locationId) : '')]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locationName = useLocationLabel();
  const { kindOf } = useUnits();
  // Any change answers the message about the last press, so it goes (F12-1).
  const changed = () => setError(null);

  // What is in store, per tool and location.
  // Less what is held for repair, which isn't lent (system audit B2).
  const available = useMemo(() => tools.flatMap((t) => t.locations.map((l) => ({ tool: t, ...l, free: lendable(l) })).filter((a) => a.free > 0)), [tools]);
  const byKey = useMemo(() => new Map(available.map((a) => [stockKey(a.tool.materialId, a.locationId), a])), [available]);
  const options = useMemo<SearchOption[]>(() => available.map((a) => ({
    value: stockKey(a.tool.materialId, a.locationId),
    label: `${a.tool.name} (${a.tool.sku}${a.tool.serialNumber ? ` · S/N ${a.tool.serialNumber}` : ''}) · ${locationName(a.locationId, a.locationName)}`,
    detail: Number(a.heldForRepair ?? 0) > 0 ? `${withUnit(a.free, a.tool.unitOfMeasure)} to lend · ${withUnit(a.heldForRepair!, a.tool.unitOfMeasure)} held for repair` : `${withUnit(a.quantity, a.tool.unitOfMeasure)} in store`,
  })), [available, locationName]);

  const asked = new Map<string, number>();
  for (const l of lines) if (l.stockKey && readQuantity(l.quantity) > 0) asked.set(l.stockKey, (asked.get(l.stockKey) ?? 0) + readQuantity(l.quantity));
  const over = new Set([...asked].filter(([k, q]) => q > (byKey.get(k)?.free ?? 0)).map(([k]) => k));
  const update = (key: number, patch: Partial<Line>) => { changed(); setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); };

  // The due date: suggested from the loan period and the project, unless chosen.
  const outDay = today();
  const projectEnd = projects.find((p) => p.projectNumber === projectNumber)?.endDate?.slice(0, 10) ?? null;
  const suggestion = suggestedDueOn(outDay, terms, projectEnd);
  const due = dueOn || suggestion.dueOn;
  const latest = latestDueOn(outDay, terms, projectEnd, isAdmin);
  const dueProblem = due < outDay ? 'The due date cannot be before today.'
    : latest && due > latest ? `The latest due date is ${formatDay(latest)}${projectEnd && latest === projectEnd ? ', when the project ends' : ''}.`
      : null;

  // What the person already has out past its due date.
  const recipient = recipients.find((r) => r.id === recipientId);
  const overdue = recipientId
    ? tools.flatMap((t) => t.loans.filter((l) => l.recipientId === recipientId && l.overdue).map((loan) => ({ tool: t, loan })))
      .sort((a, b) => b.loan.daysLate - a.loan.daysLate)
    : [];
  const blocked = overdue.length > 0 && overdueBlocks(terms, recipient?.type);
  const needsReason = !blocked && (overdue.length > 0 || serverWantsReason);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const filled = lines.filter((l) => l.stockKey || l.quantity);
    if (!recipientId) { setError('Choose who the tools are checked out to.'); return; }
    if (blocked) { setError(`${recipient?.name ?? 'This person'} has overdue tools. Check them in or change their due dates first.`); return; }
    if (filled.length === 0) { setError('Add at least one tool.'); return; }
    if (filled.some((l) => !l.stockKey)) { setError('Every line needs a tool and a quantity above zero.'); return; }
    const badQuantity = firstLineQuantityError(filled.map((l) => {
      const unit = byKey.get(l.stockKey)!.tool.unitOfMeasure;
      return { text: l.quantity, kind: kindOf(unit), unit, line: lines.indexOf(l) + 1 };
    }));
    if (badQuantity) { setError(badQuantity); return; }
    if (over.size > 0) { setError('Some lines ask for more than is in store.'); return; }
    if (dueProblem) { setError(dueProblem); return; }
    if (needsReason && !overrideReason.trim()) { setError(`Say why tools are lent to ${recipient?.name ?? 'this person'} while they have an overdue tool.`); return; }
    setBusy(true);
    try {
      const body = {
        recipientId,
        projectNumber: projectNumber || undefined,
        note: note.trim() || undefined,
        dueOn: due,
        overrideReason: needsReason ? overrideReason.trim() : undefined,
        lines: filled.map((l) => {
          const a = byKey.get(l.stockKey)!;
          return { materialId: a.tool.materialId, locationId: a.locationId, quantity: readQuantity(l.quantity) };
        }),
      };
      const posted = await api.post<{ slipId?: string }>('/tools/check-out', body, { idempotencyKey: idem.keyFor(body) });
      idem.confirm();
      const who = recipient?.name ?? 'recipient';
      onDone(`Checked out ${lentText(filled.map((l) => ({ tool: byKey.get(l.stockKey)!.tool, quantity: readQuantity(l.quantity) })))} to ${who}, due back ${formatDay(due)}`, posted?.slipId ? {
        id: posted.slipId,
        kind: 'LOAN',
        recipientId,
        recipientName: who,
        recipientType: recipient?.type ?? null,
        note: `Due back ${formatDay(due)}`,
        lines: filled.map((l) => {
          const a = byKey.get(l.stockKey)!;
          return { key: String(l.key), sku: a.tool.sku, name: a.tool.name, quantity: l.quantity.trim(), unit: a.tool.unitOfMeasure };
        }),
      } : undefined);
    } catch (err) {
      idem.resolve(err);
      const apiErr = err as ApiError;
      // The list on screen was older than the server's: it found an overdue tool this form did not know of.
      if (apiErr.details?.['overrideReasonRequired'] === true) setServerWantsReason(true);
      setError(apiErr.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <RecipientSelect
        id="loan-recipient" value={recipientId} onChange={(id) => { changed(); setRecipientId(id); setServerWantsReason(false); }} recipients={recipients} disabled={loading}
        invalid={!!error && !recipientId} label="Checked out to" help="Who takes the tools: a worker, machine, site or contractor."
      />
      {overdue.length > 0 && (
        <Alert tone={blocked ? 'danger' : 'warning'} title={`${recipient?.name ?? 'They'} ${overdue.length === 1 ? 'has an overdue tool' : `have ${overdue.length} overdue tools`}`}>
          <ul className="space-y-0.5">
            {overdue.map(({ tool, loan }) => (
              <li key={loan.loanId}>
                {tool.name} ({tool.sku}), {withUnit(loan.out, tool.unitOfMeasure)}: due {formatDay(loan.dueOn)}, {lateness(loan)}
              </li>
            ))}
          </ul>
          <p className="mt-1">{blocked
            ? 'Check them in or change their due dates on the Tools page before lending more.'
            : 'You can still lend tools, but say why below.'}</p>
        </Alert>
      )}
      <ProjectSelect id="loan-project" value={projectNumber} onChange={(p) => { changed(); setProjectNumber(p); }} projects={projects} disabled={loading} help="The project the tools are used on, if any." />
      {optionsError && <Alert tone="danger" title="Couldn't load recipients and projects">{optionsError.message}</Alert>}

      <fieldset className="space-y-3">
        <legend className="text-h3 text-surface-900 mb-2">Tools</legend>
        {lines.map((l, i) => {
          const a = byKey.get(l.stockKey);
          const tooMany = over.has(l.stockKey);
          return (
            <div key={l.key} className="grid grid-cols-1 sm:grid-cols-[1fr_6rem_auto] gap-2 items-start">
              <Field label={`Tool ${i + 1}`} htmlFor={`loan-tool-${l.key}`} help={a ? `To lend at ${locationName(a.locationId, a.locationName)}: ${withUnit(a.free, a.tool.unitOfMeasure)}` : undefined}>
                <SearchSelect
                  id={`loan-tool-${l.key}`} value={l.stockKey} onChange={(v) => update(l.key, { stockKey: v, quantity: l.quantity || '1' })}
                  options={options} placeholder="Search by name, code, serial number or location" noMatchText="No tool in store matches"
                />
              </Field>
              <Field label="Quantity" htmlFor={`loan-qty-${l.key}`} error={tooMany ? 'More than in store' : null}>
                <QuantityInput id={`loan-qty-${l.key}`} kind={kindOf(byKey.get(l.stockKey)?.tool.unitOfMeasure)} value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} invalid={tooMany} />
              </Field>
              <Button
                type="button" variant="ghost" aria-label={`Remove tool ${i + 1}`} className="sm:mt-6"
                onClick={() => { changed(); setLines((ls) => (ls.length === 1 ? [line()] : ls.filter((x) => x.key !== l.key))); }}
              >
                <Icon.Trash size={14} />
              </Button>
            </div>
          );
        })}
        <Button type="button" variant="secondary" size="sm" leadingIcon={<Icon.Plus size={14} />} onClick={() => { changed(); setLines((ls) => [...ls, line()]); }} disabled={lines.length >= 50}>
          Add another tool
        </Button>
      </fieldset>

      <Field
        label="Due back" htmlFor="loan-due" required error={dueProblem}
        help={dueOn && dueOn !== suggestion.dueOn
          ? `Suggested: ${formatDay(suggestion.dueOn)}, from ${suggestion.rule}.`
          : `From ${suggestion.rule}. Tell the person taking the tools this date.`}
      >
        <Input id="loan-due" type="date" min={outDay} max={latest} value={due} onChange={(e) => { changed(); setDueOn(e.target.value); }} invalid={!!dueProblem} required />
      </Field>
      {needsReason && (
        <Field label="Reason to lend anyway" htmlFor="loan-override" required help="Kept with the check-out in the activity log.">
          <Textarea id="loan-override" rows={2} maxLength={500} value={overrideReason} onChange={(e) => { changed(); setOverrideReason(e.target.value); }} placeholder="e.g. Second crew on the boiler job" />
        </Field>
      )}
      <Field label="Note (optional)" htmlFor="loan-note">
        <Textarea id="loan-note" rows={2} maxLength={500} value={note} onChange={(e) => { changed(); setNote(e.target.value); }} placeholder="e.g. For the Northam shutdown" />
      </Field>
      {error && <Alert tone="danger" title="Cannot check out">{error}</Alert>}
      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy} disabled={blocked}>Check out</Button>
      </div>
    </form>
  );
}

type Condition = 'GOOD' | 'DAMAGED' | 'LOST';
interface Back { quantity: string; condition: Condition; note: string; /** Where it goes back to, when its own location has closed. */ locationId: string }

export function CheckInForm({ tool, onCancel, onDone }: {
  tool: ToolRow;
  onCancel: () => void;
  onDone: (summary: string) => void;
}) {
  // Only what can still come back: a lost tool waiting for its write-off is dealt with on Write-offs to approve (F12-4).
  const loans = tool.loans.filter((l) => canComeBack(l) > 0);
  // With one loan, all of it is coming back; with several, the storeman fills in the ones that are.
  const [back, setBack] = useState<Record<string, Back>>(() => Object.fromEntries(loans.map((l) => [
    l.loanId, { quantity: loans.length === 1 ? String(canComeBack(l)) : '', condition: 'GOOD' as Condition, note: '', locationId: '' },
  ])));
  // Lost writes the tool off, which the store does, not the borrower (adjust:inventory).
  const canWriteOff = usePermissions().hasPermission('inventory:adjust');
  const { kindOf } = useUnits();
  const [busy, setBusy] = useState(false);
  // Retry-safe, as check-out is (system audit B3).
  const checkInKey = useIdempotencyKey('tool-check-in');
  const [error, setError] = useState<string | null>(null);
  // Any change answers the message about the last press, so it goes (F12-1).
  const update = (loanId: string, patch: Partial<Back>) => { setError(null); setBack((b) => ({ ...b, [loanId]: { ...b[loanId]!, ...patch } })); };
  // A loan whose location has closed since goes back somewhere open (system audit A2).
  const closedFrom = loans.some((l) => l.locationActive === false);
  const openLocations = useApi<Array<{ id: string; name: string }>>(closedFrom ? '/locations?active=true' : null);
  const needsPlace = (l: OpenLoan) => l.locationActive === false && back[l.loanId]?.condition !== 'LOST';
  const tooMany = (l: OpenLoan) => readQuantity(back[l.loanId]?.quantity ?? '') > canComeBack(l);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const typed = loans.find((l) => (back[l.loanId]?.quantity ?? '').trim() !== '' && !parseQuantity(back[l.loanId]!.quantity, kindOf(tool.unitOfMeasure), tool.unitOfMeasure, { allowZero: true, remainder: canComeBack(l) }).ok);
    if (typed) {
      const parsed = parseQuantity(back[typed.loanId]!.quantity, kindOf(tool.unitOfMeasure), tool.unitOfMeasure, { allowZero: true, remainder: canComeBack(typed) });
      setError(parsed.ok ? null : parsed.error);
      return;
    }
    const lines = loans.filter((l) => readQuantity(back[l.loanId]?.quantity ?? '') > 0);
    if (lines.length === 0) { setError('Enter how many came back.'); return; }
    if (lines.some(tooMany)) { setError('Some check-outs get back more than is out.'); return; }
    if (lines.some((l) => back[l.loanId]!.condition === 'LOST' && !back[l.loanId]!.note.trim())) { setError('Say what happened to a lost tool.'); return; }
    const homeless = lines.find((l) => needsPlace(l) && !back[l.loanId]!.locationId);
    if (homeless) { setError(`${homeless.locationName} has closed: choose where it goes back.`); return; }
    setBusy(true);
    try {
      const body = {
        lines: lines.map((l) => {
          const b = back[l.loanId]!;
          return { loanId: l.loanId, quantity: readQuantity(b.quantity), condition: b.condition, note: b.note.trim() || undefined, ...(needsPlace(l) ? { locationId: b.locationId } : {}) };
        }),
      };
      const result = await api.post<{ heldLoanIds?: string[] }>('/tools/check-in', body, { idempotencyKey: checkInKey.keyFor(body) });
      checkInKey.confirm();
      // A lost tool over the write-off limit is written off once someone else
      // approves it (ADR-028): it stays on loan, so it is not counted as checked in.
      const held = new Set(result?.heldLoanIds ?? []);
      const sum = (ls: typeof lines) => ls.reduce((n, l) => n + readQuantity(back[l.loanId]!.quantity), 0);
      const checkedIn = sum(lines.filter((l) => !(back[l.loanId]!.condition === 'LOST' && held.has(l.loanId))));
      const waiting = sum(lines.filter((l) => back[l.loanId]!.condition === 'LOST' && held.has(l.loanId)));
      // A damaged tool is held for repair: say so, as the row will (F12-3).
      const damaged = sum(lines.filter((l) => back[l.loanId]!.condition === 'DAMAGED'));
      const hold = damaged === 0 ? ''
        : damaged === checkedIn ? `. Held for repair: not lent until marked repaired or written off`
          : `. Of that, ${withUnit(damaged, tool.unitOfMeasure)} held for repair: not lent until marked repaired or written off`;
      // "It" is the figure written off, so the wording holds for 1 each or 1,5 m alike.
      const waits = `writing off ${withUnit(waiting, tool.unitOfMeasure)} of ${tool.name}, lost, waits for someone else to approve it under Write-offs to approve; until then it stays on loan.`;
      onDone(waiting === 0 ? `Checked in ${withUnit(checkedIn, tool.unitOfMeasure)} of ${tool.name}${hold}`
        : checkedIn === 0 ? `Nothing checked in yet: ${waits}`
          : `Checked in ${withUnit(checkedIn, tool.unitOfMeasure)} of ${tool.name}${hold}. Separately, ${waits}`);
    } catch (err) {
      checkInKey.resolve(err);
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {loans.map((l) => {
        const b = back[l.loanId]!;
        return (
          <fieldset key={l.loanId} className="surface-muted rounded p-3 space-y-3">
            <legend className="sr-only">Checked out to {l.recipientName ?? 'not recorded'}</legend>
            <div className="text-sm">
              <span className="font-medium text-surface-900">{l.recipientName ?? 'Not recorded'}</span>
              <span className="text-surface-600"> · {withUnit(l.out, tool.unitOfMeasure)} out since {formatDate(l.checkedOutAt)}{l.projectNumber ? ` · ${l.projectNumber}` : ''}</span>
              {lostWriteOffStates(l, tool.unitOfMeasure).map((s) => (
                <div key={s.to} className="text-xs text-surface-500">{s.text}, under Write-offs to approve: not checked in again.</div>
              ))}
              <div><LoanDue loan={l} /></div>
              <div className="text-xs text-surface-500">From {l.locationName}{l.locationActive === false ? ', which has closed since' : '; it goes back there'}. Checked out by {l.checkedOutBy}.{l.note ? ` ${l.note}` : ''}</div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[6rem_10rem_1fr] gap-2 items-start">
              <Field label="Back now" htmlFor={`back-qty-${l.loanId}`} error={tooMany(l) ? 'More than out' : null}>
                <QuantityInput id={`back-qty-${l.loanId}`} kind={kindOf(tool.unitOfMeasure)} value={b.quantity} onChange={(e) => update(l.loanId, { quantity: e.target.value })} invalid={tooMany(l)} />
              </Field>
              <Field label="Condition" htmlFor={`back-cond-${l.loanId}`}>
                <Select id={`back-cond-${l.loanId}`} value={b.condition} onChange={(e) => update(l.loanId, { condition: e.target.value as Condition })}>
                  <option value="GOOD">Good</option>
                  <option value="DAMAGED">Damaged</option>
                  {canWriteOff && <option value="LOST">Lost (write off)</option>}
                </Select>
              </Field>
              <Field label={b.condition === 'LOST' ? 'What happened' : 'Note (optional)'} htmlFor={`back-note-${l.loanId}`} required={b.condition === 'LOST'}>
                <Input id={`back-note-${l.loanId}`} maxLength={500} value={b.note} onChange={(e) => update(l.loanId, { note: e.target.value })} placeholder={b.condition === 'DAMAGED' ? 'e.g. Chuck damaged' : undefined} />
              </Field>
            </div>
            {needsPlace(l) && (
              <Field label="Goes back to" htmlFor={`back-loc-${l.loanId}`} required help={`${l.locationName} has closed, so choose an open location.`}>
                <Select id={`back-loc-${l.loanId}`} value={b.locationId} onChange={(e) => update(l.loanId, { locationId: e.target.value })}>
                  <option value="">Choose a location</option>
                  {(openLocations.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Select>
              </Field>
            )}
          </fieldset>
        );
      })}
      {error && <Alert tone="danger" title="Cannot check in">{error}</Alert>}
      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy}>Check in</Button>
      </div>
    </form>
  );
}

/**
 * A different due date for a loan still out, later or earlier, with a reason.
 * Each change is kept and listed on Movements, so a wrong date is put right by
 * changing it again.
 */
export function ChangeDueDateForm({ tool, loan, onCancel, onDone }: {
  tool: ToolRow;
  loan: OpenLoan;
  onCancel: () => void;
  onDone: (summary: string) => void;
}) {
  const terms = useLoanTerms();
  const isAdmin = useIsAdmin();
  const { projects } = useIssueOptions();
  // Retry-safe: a retry after a lost response replays the change instead of adding a second.
  const idem = useIdempotencyKey('change-tool-due-date');
  const projectEnd = projects.find((p) => p.projectNumber === loan.projectNumber)?.endDate?.slice(0, 10) ?? null;
  // The server counts the longest loan from the South African day it went out (F12-5).
  const latest = latestDueOn(outDayOf(loan.checkedOutAt), terms, projectEnd, isAdmin);
  const earliest = today();
  // Most changes give more time, so offer a later date first.
  const suggested = (() => {
    const from = loan.dueOn > earliest ? loan.dueOn : earliest;
    const pick = addDays(from, terms.defaultDays);
    return latest && pick > latest ? latest : pick;
  })();
  const atLimit = latest !== undefined && latest < earliest;
  const [dueOn, setDueOn] = useState(atLimit || suggested === loan.dueOn ? '' : suggested);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!dueOn) { setError('Choose the new due date.'); return; }
    if (dueOn === loan.dueOn) { setError(`The tool is already due back on ${formatDay(dueOn)}.`); return; }
    if (dueOn < earliest) { setError('The due date cannot be before today.'); return; }
    if (latest && dueOn > latest) { setError(`The latest due date is ${formatDay(latest)}.`); return; }
    if (!reason.trim()) { setError('Say why the due date is changing.'); return; }
    const body = { dueOn, reason: reason.trim() };
    setBusy(true);
    try {
      await api.post(`/tools/loans/${loan.loanId}/due-date`, body, { idempotencyKey: idem.keyFor({ loanId: loan.loanId, ...body }) });
      idem.confirm();
      onDone(`${tool.name} with ${loan.recipientName ?? 'its borrower'} is now due back ${formatDay(dueOn)}`);
    } catch (err) {
      idem.resolve(err);
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="surface-muted rounded p-3 text-sm space-y-1">
        <div>
          <span className="font-medium text-surface-900">{loan.recipientName ?? 'Not recorded'}</span>
          <span className="text-surface-600"> · {withUnit(loan.out, tool.unitOfMeasure)} out since {formatDate(loan.checkedOutAt)}{loan.projectNumber ? ` · ${loan.projectNumber}` : ''}</span>
        </div>
        <LoanDue loan={loan} />
        {loan.extensions.length > 0 && (
          <ul className="text-xs text-surface-500 space-y-0.5">
            {loan.extensions.map((x) => (
              <li key={x.extendedAt}>
                Moved {movedWay(x.previousDueOn, x.dueOn)} to {formatDay(x.dueOn)} by {x.extendedBy} on {formatDate(x.extendedAt)}: {x.reason}
              </li>
            ))}
          </ul>
        )}
      </div>
      {atLimit ? (
        <Alert tone="warning" title="This due date cannot be changed">
          {projectEnd && latest === projectEnd
            ? `Project ${loan.projectNumber} ends on ${formatDay(projectEnd)}. Move the project's end date to lend the tool for longer, or check it in.`
            : `A tool can be lent for at most ${terms.maxDays} days. Only an administrator can set a later date; otherwise check it in.`}
        </Alert>
      ) : (
        <>
          <Field label="New due date" htmlFor="due-date-new" required help={`Later or earlier, from today${latest ? ` to ${formatDay(latest)}` : ''}.`}>
            <Input id="due-date-new" type="date" min={earliest} max={latest} value={dueOn} onChange={(e) => { setError(null); setDueOn(e.target.value); }} required />
          </Field>
          <Field label="Why the date is changing" htmlFor="due-date-reason" required>
            <Textarea id="due-date-reason" rows={2} maxLength={500} value={reason} onChange={(e) => { setError(null); setReason(e.target.value); }} placeholder="e.g. Shutdown over-ran by a week, or the wrong date was picked" />
          </Field>
          <p className="text-meta">The earlier dates are kept, and the change is listed on Movements.</p>
        </>
      )}
      {error && <Alert tone="danger" title="Cannot change the due date">{error}</Alert>}
      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy} disabled={atLimit}>Change due date</Button>
      </div>
    </form>
  );
}

/**
 * Dealing with a tool held for repair (system audit B2): repaired, so it can be
 * lent again, or written off as damaged. Over the write-off limit, the
 * write-off waits for someone else to approve it, and the tool stays held.
 */
export function RepairForm({ tool, repair, mode, onCancel, onDone }: {
  tool: ToolRow; repair: ToolRepairRow; mode: 'repaired' | 'write-off';
  onCancel: () => void; onDone: (message: string) => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useIdempotencyKey(`tool-repair-${mode}`);
  const writeOff = mode === 'write-off';
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (writeOff && !note.trim()) { setError('Say why it can\u2019t be repaired.'); return; }
    setBusy(true);
    try {
      const body = { note: note.trim() || undefined };
      const result = await api.post<{ status?: 'POSTED' | 'PENDING_APPROVAL' }>(`/tools/repairs/${encodeURIComponent(repair.id)}/${mode}`, body, { idempotencyKey: idem.keyFor(body) });
      idem.confirm();
      const what = `${withUnit(repair.quantity, tool.unitOfMeasure)} of ${tool.name}`;
      onDone(!writeOff ? `${what} repaired: it can be lent again`
        : result?.status === 'PENDING_APPROVAL' ? `Writing off ${what} waits for someone else to approve it under Write-offs to approve; until then it stays held`
          : `${what} written off as damaged`);
    } catch (err) {
      idem.resolve(err);
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-surface-600">
        {withUnit(repair.quantity, tool.unitOfMeasure)} of {tool.name} at {repair.locationName}, checked in damaged {formatDate(repair.reportedAt)} by {repair.reportedBy}{repair.note ? `: ${repair.note}` : '.'}
      </p>
      <Field label={writeOff ? 'Why it can\u2019t be repaired' : 'What was done (optional)'} htmlFor="repair-note" required={writeOff}>
        <Textarea id="repair-note" rows={2} maxLength={500} value={note} onChange={(e) => { setError(null); setNote(e.target.value); }} placeholder={writeOff ? 'e.g. Motor burnt out' : 'e.g. New chuck fitted'} invalid={writeOff && !!error && !note.trim()} />
      </Field>
      {error && <Alert tone="danger" title={writeOff ? 'Not written off' : 'Not saved'}>{error}</Alert>}
      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant={writeOff ? 'danger' : 'primary'} type="submit" loading={busy}>{writeOff ? 'Write off' : 'Mark repaired'}</Button>
      </div>
    </form>
  );
}
