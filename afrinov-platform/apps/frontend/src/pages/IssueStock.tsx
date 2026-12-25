// Issue stock at the store counter: one recipient, an optional project, and
// any number of items, booked all-or-nothing. Stores stock posts at once (POST
// /inventory-issues). Project material is the project's own stock, and goes to
// the Workshop Manager for approval before it leaves the store (POST
// /issue-requests, ADR-043); Stores stock is never issued to a project.
import { useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Field, Textarea } from '../components/Field';
import { SearchSelect, type SearchOption } from '../components/SearchSelect';
import { Alert } from '../components/Alert';
import { ErrorState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { RecipientSelect, ProjectSelect, useIssueOptions } from '../components/IssueFields';
import { usePermissions } from '../hooks/usePermissions';
import { NoAccess } from '../components/NoAccess';
import { api, type ApiError } from '../api/client';
import { today } from '../lib/dates';
import { useIdempotencyKey } from '../lib/idempotency';
import { announceIssuesChanged } from '../hooks/useIssuesWaiting';
import type { CurrentStockRow } from '../api/types';
import { sectionOf } from '../lib/categories';
import { isStoresStock, balanceKey } from '../lib/heldFor';
import { useLocationLabel } from '../hooks/useLocationLabel';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { issuePrefillOf } from '../lib/issuePrefill';
import { QuantityInput } from '../components/QuantityInput';
import { useUnits } from '../hooks/useUnits';
import { firstLineQuantityError, readQuantity } from '../lib/quantity';
import { HandoverPanel, type HandoverSlip } from '../components/HandoverPanel';
import { describeReceipt, useReceiptMode } from '../lib/receipts';
import type { ReceiptSummary } from '../api/types';


interface Line { key: number; stockKey: string; quantity: string }

/** GET /issue-requests/summary: what the waiting requests ask of each project's stock. */
interface WaitingSummary { stock?: Array<{ projectNumber: string; materialId: string; locationId: string; quantity: string }> }

/** At most this many lines on one slip, as the server takes. */
export const MAX_ISSUE_LINES = 50;

// One option per balance: an item at a location, Stores stock or a project's own.
const stockKey = balanceKey;

// A completed or cancelled project takes no more stock: its leftovers go to Stores.
const isClosed = (status: string | undefined) => status === 'COMPLETED' || status === 'CANCELLED';

/** The project a row's stock goes to: the one it is held for. Null for Stores stock. */
const projectOf = (r: CurrentStockRow): string | null => r.heldForProject || null;

/**
 * What an issue to a project may take: only the stock held for that project
 * (ADR-043). Stores stock has nothing to do with projects, so it is issued on
 * its own, with no project.
 */
const fitsProject = (r: CurrentStockRow, projectNumber: string) => projectOf(r) === projectNumber;

let nextKey = 1;
const emptyLine = (): Line => ({ key: nextKey++, stockKey: '', quantity: '' });

export function IssueStock() {
  const stock = useApi<CurrentStockRow[]>('/reports/current-stock');
  const { recipients, projects, loading, error: optionsError, reload: reloadOptions } = useIssueOptions();
  const [recipientId, setRecipientId] = useState('');
  const [projectNumber, setProjectNumber] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  // The line just added with "Add another item", so its search box gets focus.
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The issue just posted, kept on the page (a toast fades) with a way to its slip.
  const [last, setLast] = useState<{ who: string; recipientId: string; count: number; receipt?: ReceiptSummary | null } | null>(null);
  // The project issue just sent for approval (ADR-043): nothing has left the store yet.
  const [sent, setSent] = useState<{ who: string; projectNumber: string; count: number } | null>(null);
  // The slip just posted, while the person collecting confirms it (ADR-034).
  const [handover, setHandover] = useState<HandoverSlip | null>(null);
  const receiptMode = useReceiptMode();
  const toast = useToast();
  const locationName = useLocationLabel();
  const idem = useIdempotencyKey('issue-stock');
  const requestKey = useIdempotencyKey('issue-request');
  const { kindOf } = useUnits();
  // Project stock already asked for and waiting for approval: a new request
  // may not take it, so the form counts it before the server does (F05-1).
  const waitingSummary = useApi<WaitingSummary>('/issue-requests/summary');
  const waitingByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of waitingSummary.data?.stock ?? []) {
      const k = balanceKey({ materialId: w.materialId, locationId: w.locationId, heldForProject: w.projectNumber });
      m.set(k, (m.get(k) ?? 0) + Number(w.quantity));
    }
    return m;
  }, [waitingSummary.data]);
  // What a line may take: Stores stock all of it, a project's stock what isn't waiting already.
  const freeOf = (r: CurrentStockRow) => Math.max(0, Number(r.quantity) - (r.heldForProject ? waitingByKey.get(stockKey(r)) ?? 0 : 0));
  const waitingOn = (r: CurrentStockRow) => (r.heldForProject ? waitingByKey.get(stockKey(r)) ?? 0 : 0);
  // A note for the Workshop Manager, sent with a project request (F05-2). It
  // belongs to the project it was typed for: another project starts with none.
  const [noteDraft, setNoteDraft] = useState({ project: '', text: '' });

  // Only items with stock can be issued, and tools are lent on the Tools page
  // instead. Nor from a deactivated item or location, which the server refuses
  // (Qodo, PR #132). A Projects item's Stores stock is a leftover, which moves to
  // Stores before it is issued (ADR-043). Stock held for a project is that
  // project's, whatever its item says, and is offered while that project takes
  // issues: active, and neither completed nor cancelled (Qodo, PR #145).
  const takesIssues = useMemo(() => new Set(projects.filter((p) => !isClosed(p.status)).map((p) => p.projectNumber)), [projects]);
  const available = useMemo(
    () => (stock.data ?? []).filter((r) => Number(r.quantity) > 0 && r.category !== 'TOOLS'
      && r.materialActive !== false && r.locationActive !== false
      && (isStoresStock(r)
        ? sectionOf(r.category) !== 'PROJECTS'
        : takesIssues.has(r.heldForProject!)))
      .sort((a, b) => a.materialName.localeCompare(b.materialName) || a.locationName.localeCompare(b.locationName)),
    [stock.data, takesIssues],
  );
  const byKey = useMemo(() => new Map(available.map((r) => [stockKey(r), r])), [available]);

  // Project material goes only to its own project: a line holding some sets the
  // issue's project, which can't change while it is there. Once the issue has a
  // project, only that project's stock is offered; with none, only Stores stock
  // (ADR-043).
  const lockedBy = lines.map((l) => byKey.get(l.stockKey)).find((r) => r && projectOf(r));
  const issueProject = (lockedBy && projectOf(lockedBy)) || projectNumber;
  const note = noteDraft.project === issueProject ? noteDraft.text : '';
  const itemOptions = useMemo<SearchOption[]>(() => available
    .filter((r) => !issueProject || fitsProject(r, issueProject))
    .map((r) => ({
      value: stockKey(r),
      label: `${r.materialName} (${r.materialSku}) · ${locationName(r.locationId, r.locationName)}${r.heldForProject ? ` · held for ${r.heldForProject}` : ''}`,
      detail: waitingOn(r) > 0
        ? `${r.quantity} ${r.unitOfMeasure} held, ${freeOf(r)} free: ${waitingOn(r)} waiting for approval`
        : `${r.quantity} ${r.unitOfMeasure} on hand`,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- freeOf and waitingOn read waitingByKey
    })), [available, issueProject, locationName, waitingByKey]);
  const projectOptions = useMemo(() => {
    const open = projects.filter((p) => !isClosed(p.status));
    const locked = lockedBy && projectOf(lockedBy);
    return locked && !open.some((p) => p.projectNumber === locked)
      ? [{ projectNumber: locked, name: lockedBy?.heldForProject ? null : lockedBy?.project?.name ?? null }, ...open]
      : open;
  }, [projects, lockedBy]);

  // An item's page links here with ?materialId=: once stock has loaded, the
  // first line starts on that item, at the location that holds the most.
  const [params] = useSearchParams();
  // With ?project=, only the stock of it held for that project, not another
  // project's larger balance (Qodo, PR #149). That waits for the projects too.
  const [preset, setPreset] = useState(() => params.get('materialId'));
  const presetProject = params.get('project');
  if (preset && stock.data && (!presetProject || !loading)) {
    setPreset(null);
    const best = available.filter((r) => r.materialId === preset && (!presetProject || projectOf(r) === presetProject))
      .sort((a, b) => Number(b.quantity) - Number(a.quantity))[0];
    if (best) setLines([{ ...emptyLine(), stockKey: stockKey(best) }]);
  }

  // Issue it now, from Receive stock: a project delivery just booked starts as
  // this issue, its project set and each line what arrived (no more than is
  // still held). Once stock and the projects have loaded, as the offer depends
  // on both (Project Material Through the Store Roadmap, Phase 4).
  const routeState = useLocation().state;
  const [prefill, setPrefill] = useState(() => issuePrefillOf(routeState));
  // Lines of that delivery that can't be issued here any more (Qodo, PR #146).
  const [notFilled, setNotFilled] = useState(0);
  if (prefill && stock.data && !loading) {
    setPrefill(null);
    const filled = prefill.lines.flatMap((l) => {
      const row = byKey.get(stockKey({ materialId: l.materialId, locationId: l.locationId, heldForProject: prefill.projectNumber }));
      return row ? [{ ...emptyLine(), stockKey: stockKey(row), quantity: String(Math.min(l.quantity, Number(row.quantity))) }] : [];
    });
    if (filled.length > 0) {
      setProjectNumber(prefill.projectNumber);
      setLines(filled);
    }
    setNotFilled(prefill.lines.length - filled.length);
  }

  // Requested per item and location, across lines, to warn before submitting.
  const requested = new Map<string, number>();
  for (const l of lines) {
    const q = readQuantity(l.quantity);
    if (l.stockKey && q > 0) requested.set(l.stockKey, (requested.get(l.stockKey) ?? 0) + q);
  }
  const overIssued = new Set([...requested].filter(([k, q]) => { const r = byKey.get(k); return q > (r ? freeOf(r) : 0); }).map(([k]) => k));

  // A change to the form answers the last refusal: it no longer stays up after the line is fixed (F05-6).
  function update(key: number, patch: Partial<Line>) {
    setError(null);
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  // Picking a project drops the Stores lines already chosen: Stores stock isn't
  // issued to a project (ADR-043). (The project can't change while a line holds
  // project material.)
  function chooseProject(next: string) {
    setError(null);
    setProjectNumber(next);
    if (!next) return;
    setLines((ls) => {
      const kept = ls.filter((l) => { const r = byKey.get(l.stockKey); return !l.stockKey || (r && fitsProject(r, next)); });
      return kept.length > 0 ? kept : [emptyLine()];
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const filled = lines.filter((l) => l.stockKey || l.quantity);
    if (!recipientId) { setError('Choose who the stock is issued to.'); return; }
    if (filled.length === 0) { setError('Add at least one item.'); return; }
    if (filled.some((l) => !l.stockKey)) { setError('Every line needs an item and a quantity above zero.'); return; }
    const badQuantity = firstLineQuantityError(filled.map((l) => {
      const r = byKey.get(l.stockKey)!;
      return { text: l.quantity, kind: kindOf(r.unitOfMeasure), unit: r.unitOfMeasure, line: lines.indexOf(l) + 1 };
    }));
    if (badQuantity) { setError(badQuantity); return; }
    // Until what already waits is known, a project request could ask for it again (F05-1).
    if (issueProject && (!waitingSummary.data || waitingSummary.stale)) {
      waitingSummary.reload();
      setError(waitingSummary.error
        ? 'Couldn’t check what is already waiting for approval. Try again in a moment.'
        : 'Still checking what is already waiting for approval. Try again in a moment.');
      return;
    }
    if (overIssued.size > 0) {
      const waits = [...overIssued].some((k) => { const r = byKey.get(k); return !!r && waitingOn(r) > 0; });
      setError(waits ? 'Some lines ask for more than is free: part of that stock is already waiting for approval.' : 'Some lines ask for more than is in stock.');
      return;
    }

    setBusy(true);
    // Project material waits for the Workshop Manager's approval (ADR-043): nothing posts yet.
    if (issueProject) {
      try {
        const requestBody = {
          recipientId,
          projectNumber: issueProject,
          ...(note.trim() ? { note: note.trim() } : {}),
          lines: filled.map((l) => {
            const r = byKey.get(l.stockKey)!;
            return { materialId: r.materialId, locationId: r.locationId, quantity: readQuantity(l.quantity) };
          }),
        };
        await api.post('/issue-requests', requestBody, { idempotencyKey: requestKey.keyFor(requestBody) });
        const who = recipients.find((r) => r.id === recipientId)?.name ?? 'recipient';
        setLast(null);
        setSent({ who, projectNumber: issueProject, count: filled.length });
        announceIssuesChanged();
        toast.success(`Sent to the Workshop Manager: ${filled.length} item${filled.length === 1 ? '' : 's'} for ${issueProject}`);
        setLines([emptyLine()]);
        setProjectNumber('');
        setNotFilled(0);
        setNoteDraft({ project: '', text: '' });
        requestKey.confirm();
        waitingSummary.reload();
      } catch (err) {
        requestKey.resolve(err);
        setError((err as ApiError).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const issueBody = {
        recipientId,
        lines: filled.map((l) => {
          const r = byKey.get(l.stockKey)!;
          return { materialId: r.materialId, locationId: r.locationId, quantity: readQuantity(l.quantity) };
        }),
      };
      const posted = await api.post<{ issueId?: string }>('/inventory-issues', issueBody, { idempotencyKey: idem.keyFor(issueBody) });
      const recipient = recipients.find((r) => r.id === recipientId);
      const who = recipient?.name ?? 'recipient';
      setSent(null);
      setLast({ who, recipientId, count: filled.length });
      // The slip has posted; now the person collecting confirms it, unless the setting is Off.
      // The panel says it was issued, so no toast covers its buttons on a small screen.
      const handingOver = !!posted?.issueId && receiptMode !== 'off';
      if (!handingOver) toast.success(`Issued ${filled.length} item${filled.length === 1 ? '' : 's'} to ${who}`);
      if (handingOver && posted?.issueId) {
        setHandover({
          id: posted.issueId,
          kind: 'ISSUE',
          recipientId,
          recipientName: who,
          recipientType: recipient?.type ?? null,
          note: 'No project',
          lines: filled.map((l) => {
            const r = byKey.get(l.stockKey)!;
            return { key: String(l.key), sku: r.materialSku, name: r.materialName, quantity: l.quantity.trim(), unit: r.unitOfMeasure };
          }),
        });
      }
      setLines([emptyLine()]);
      setProjectNumber('');
      setNotFilled(0);
      // The submission succeeded: the next one is a new operation, so it gets a
      // fresh key rather than replaying this one.
      idem.confirm();
      stock.reload();
    } catch (err) {
      // A failed or unconfirmed attempt keeps its key, so a retry of the same
      // request replays rather than posting the issue twice. Only a "key reused
      // for different details" refusal clears it.
      idem.resolve(err);
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  // Reached by a typed or old link: say so rather than offer a form the server would refuse.
  const allowed = usePermissions().hasPermission('inventory:issue');
  if (!allowed) return <NoAccess title="Issue stock" action="issue stock" />;

  return (
    <div>
      <PageHeader
        title="Issue stock"
        description={<>Record stock leaving the store: who took it, for which project, and which items. Stores stock is issued at once; a project’s material goes to the Workshop Manager for approval first. Tools are checked out, not issued: do that on <Link to="/tools" className="btn-link">Tools</Link>.</>}
        breadcrumb={[{ label: 'Stock', to: '/stock' }, { label: 'Issue stock' }]}
      />

      {stock.error && !stock.stale && <ErrorState error={stock.error} onRetry={stock.reload} />}
      {stock.stale && <StaleDataNotice error={stock.error} onRetry={stock.reload} />}

      {last && (
        <Alert tone="success" title={`Issued ${last.count} item${last.count === 1 ? '' : 's'} to ${last.who}`} className="mb-4 max-w-4xl">
          {last.receipt !== undefined && (
            <span className="block mb-1">{last.receipt && last.receipt.method !== 'NONE' ? describeReceipt(last.receipt, last.who).text : 'Not confirmed by the person collecting. It can be confirmed later from the slip.'}</span>
          )}
          {/* Today's issues to them, newest first, in the slip layout that prints. */}
          <Link to={`/movements?report=issued&view=cards&recipientId=${encodeURIComponent(last.recipientId)}&from=${today()}&to=${today()}`} className="btn-link">
            See the issue slip in Movements
          </Link>
          {' '}to check or print it. The form below is ready for the next issue.
        </Alert>
      )}

      {sent && (
        <Alert tone="info" title={`Sent for approval: ${sent.count} item${sent.count === 1 ? '' : 's'} for ${sent.projectNumber}, to ${sent.who}`} className="mb-4 max-w-4xl">
          Nothing has left the store yet. It is issued once the Workshop Manager approves it, and their approval stands as the slip’s confirmation.
          {' '}<Link to="/stock/issue-approvals" className="btn-link">See it in Issues to approve</Link>, where you can cancel it while it waits.
        </Alert>
      )}

      {notFilled > 0 && (
        <Alert tone="warning" title={`${notFilled} line${notFilled === 1 ? '' : 's'} of that delivery can’t be issued here`} className="mb-4 max-w-4xl">
          It may have been issued already, or its item, location or project is no longer in use.
        </Alert>
      )}

      {(!stock.error || stock.stale) && (
        <form onSubmit={submit} className="surface-card p-4 space-y-5 max-w-4xl" noValidate>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <RecipientSelect id="issue-recipient" value={recipientId} onChange={(v) => { setError(null); setRecipientId(v); }} recipients={recipients} disabled={loading} invalid={!!error && !recipientId} />
            <ProjectSelect
              id="issue-project"
              label="Project"
              value={issueProject}
              onChange={chooseProject}
              projects={projectOptions}
              disabled={loading || !!lockedBy}
              help={lockedBy
                ? `Set by ${lockedBy.materialSku}: project material is issued only to its own project, on the Workshop Manager’s approval.`
                : issueProject ? `Only stock held for ${issueProject} is listed. It goes to the Workshop Manager for approval before it is issued.` : 'Leave empty for Stores stock. Choose a project to send its material for approval.'}
            />
          </div>
          {optionsError && (
            <Alert tone="danger" title="Couldn't load recipients and projects">
              {optionsError.message} <button type="button" className="btn-link" onClick={reloadOptions}>Try again</button>
            </Alert>
          )}
          {!loading && !optionsError && recipients.length === 0 && (
            <Alert tone="info" title="No recipients yet">
              Add the people and places stock is issued to on the <Link to="/recipients" className="btn-link">Recipients</Link> page.
            </Alert>
          )}

          <fieldset className="space-y-3">
            <legend className="text-h3 text-surface-900 mb-2">Items</legend>
            {lines.map((l, i) => {
              const row = byKey.get(l.stockKey);
              const over = overIssued.has(l.stockKey);
              return (
                <div key={l.key} className="grid grid-cols-1 sm:grid-cols-[1fr_9rem_auto] gap-2 items-start">
                  <Field label={`Item ${i + 1}`} htmlFor={`issue-item-${l.key}`} help={row ? `${row.heldForProject ? `Held for ${row.heldForProject} at` : 'On hand at'} ${locationName(row.locationId, row.locationName)}: ${row.quantity} ${row.unitOfMeasure}${waitingOn(row) > 0 ? `, of which ${waitingOn(row)} is waiting for approval, so ${freeOf(row)} is free` : ''}` : undefined}>
                    <SearchSelect
                      id={`issue-item-${l.key}`}
                      value={l.stockKey}
                      onChange={(v) => update(l.key, { stockKey: v })}
                      options={itemOptions}
                      placeholder={stock.loading ? 'Loading stock…' : 'Search by name, code or location'}
                      noMatchText={issueProject ? `No ${issueProject} material in stock matches` : 'No item in stock matches'}
                      disabled={stock.loading}
                      autoFocus={focusKey === l.key}
                    />
                  </Field>
                  <Field label="Quantity" htmlFor={`issue-qty-${l.key}`} error={over ? (row && waitingOn(row) > 0 ? 'More than is free' : 'More than on hand') : null}>
                    <QuantityInput id={`issue-qty-${l.key}`} kind={kindOf(row?.unitOfMeasure)} unit={row?.unitOfMeasure} value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} invalid={over} />
                  </Field>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Remove item ${i + 1}`}
                    className="sm:mt-6"
                    onClick={() => { setError(null); setLines((ls) => (ls.length === 1 ? [emptyLine()] : ls.filter((x) => x.key !== l.key))); }}
                  >
                    <Icon.Trash size={14} />
                  </Button>
                </div>
              );
            })}
            <Button type="button" variant="secondary" leadingIcon={<Icon.Plus size={14} />} onClick={() => { const line = emptyLine(); setFocusKey(line.key); setLines((ls) => [...ls, line]); }} disabled={lines.length >= MAX_ISSUE_LINES}>
              Add another item
            </Button>
            {lines.length >= MAX_ISSUE_LINES && (
              <p className="text-meta text-xs" role="status">A slip holds at most {MAX_ISSUE_LINES} items: issue these, then start another slip for the rest.</p>
            )}
          </fieldset>

          {issueProject && (
            <Field label="Note for the Workshop Manager (optional)" htmlFor="issue-note" help="Shown with the request on Issues to approve.">
              <Textarea id="issue-note" value={note} onChange={(e) => setNoteDraft({ project: issueProject, text: e.target.value })} maxLength={500} rows={2} placeholder="e.g. For the drive pulley, needed Monday" />
            </Field>
          )}

          {error && <Alert tone="danger" title="Cannot issue">{error}</Alert>}

          <div className="entry-actions flex justify-end gap-2 py-3 border-t border-surface-200">
            <Link to="/stock"><Button type="button" variant="ghost" disabled={busy}>Back to stock</Button></Link>
            <Button type="submit" variant="primary" loading={busy}>{issueProject ? 'Send for approval' : 'Issue stock'}</Button>
          </div>
        </form>
      )}

      {handover && (
        <HandoverPanel
          slip={handover}
          mode={receiptMode}
          onClose={(receipt) => { setHandover(null); setLast((l) => (l ? { ...l, receipt } : l)); }}
        />
      )}
    </div>
  );
}
