// A Dimensional Inspection Report measured on screen (ADR-064): the Quality
// Engineer types each reading as the floor measures, the row shows IN or OUT
// against its tolerance (or takes a PASS or FAIL where the tolerance can't be
// read), rows can be added while measuring, and each part's disposition follows
// from its rows. Submitting raises an NCR for a rejected part. The server
// decides every rule; this shows what it will decide.
import { useState } from 'react';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Input, Select } from '../components/Field';
import { Icon } from '../components/Icon';
import { formatDateTime } from '../lib/format';
import { SIGNATURE_LABEL, autoResult, dispositionOf, resultOf, signaturesOf, type ReadingPart, type ReadingRow, type ReportSignature, type RowResult } from '../lib/inspection';

const RESULT_TONE: Record<RowResult, 'success' | 'danger'> = { IN: 'success', OUT: 'danger', PASS: 'success', FAIL: 'danger' };
const RESULT_LABEL: Record<RowResult, string> = { IN: 'In', OUT: 'Out', PASS: 'Pass', FAIL: 'Fail' };
const blankRow = (): ReadingRow => ({ feature: '', nominal: '', tolerance: '', instrument: '', instrumentId: '', addedOnFloor: true });

/** The readings of each part: entered while the report is open, shown as submitted afterwards. */
export function ReadingsPanel({ parts: initial, editable, busy, onSave, onSubmit }: {
  parts: ReadingPart[]; editable: boolean; busy: boolean;
  onSave: (parts: ReadingPart[]) => void; onSubmit: (parts: ReadingPart[]) => void;
}) {
  const [parts, setParts] = useState<ReadingPart[]>(() => initial.map((p) => ({ ...p, features: p.features.map((f) => ({ ...f })) })));
  const [confirming, setConfirming] = useState(false);
  const setRow = (i: number, n: number, change: Partial<ReadingRow>) =>
    setParts((all) => all.map((p, j) => (j === i ? { ...p, features: p.features.map((f, m) => (m === n ? { ...f, ...change } : f)) } : p)));
  // A row's text is typed only where it was left blank to fill in, or added while measuring.
  const textEditable = (i: number, n: number) => editable && (parts[i]!.features[n]!.addedOnFloor || !initial[i]?.features[n]?.feature);
  const cell = 'border border-surface-200 p-1';
  const payload = () => parts.map((p) => ({ ...p, features: p.features.map(({ result: _r, ...f }) => f) }));
  const decisions = parts.map((p) => ({ part: p, d: dispositionOf(p) }));

  return (
    <section aria-label="Readings" className="space-y-4">
      <h3 className="text-sm font-semibold text-surface-900">Readings</h3>
      {parts.map((p, i) => {
        const d = editable ? dispositionOf(p) : p.disposition ?? null;
        return (
          <fieldset key={p.partNo} className="border border-surface-300 rounded" aria-label={`Readings of ${p.partNo}`}>
            <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2 text-sm">
              <span className="font-semibold">{p.partNo}</span><span className="text-surface-400" aria-hidden="true">|</span><span>{p.name}</span>
              <span className="sm:ml-auto">
                {d === 'ACCEPTED' && <Badge tone="success" dot>Accept</Badge>}
                {d === 'REJECTED' && <Badge tone="danger" dot>{p.ncrRef ? `Reject · ${p.ncrRef}` : editable ? 'Reject: an NCR is raised on submitting' : 'Reject'}</Badge>}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse min-w-[52rem]">
                <thead className="bg-surface-50 text-surface-600">
                  <tr>
                    <th className={`${cell} w-10`}>Item</th><th className={cell}>Feature / Description</th><th className={`${cell} w-20`}>Nominal</th>
                    <th className={`${cell} w-20`}>Tolerance</th><th className={`${cell} w-32`}>Instrument</th><th className={`${cell} w-24`}>Instrument ID</th>
                    <th className={`${cell} w-28`}>Measured size</th><th className={`${cell} w-28`}>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {p.features.map((f, n) => {
                    const L = String.fromCharCode(65 + n);
                    const r = editable ? resultOf(f) : f.result ?? resultOf(f);
                    const judge = editable && !!f.measured?.trim() && autoResult(f) === null;
                    const text = (k: 'feature' | 'nominal' | 'tolerance', label: string) => (textEditable(i, n)
                      ? <Input aria-label={`${label} ${L} of ${p.partNo}`} maxLength={k === 'feature' ? 200 : 50} value={f[k]} onChange={(e) => setRow(i, n, { [k]: e.target.value })} />
                      : f[k]);
                    return (
                      <tr key={n} className={r === 'OUT' || r === 'FAIL' ? 'bg-danger-50' : undefined}>
                        <td className={`${cell} text-center text-surface-600`}>{L}{f.addedOnFloor && <span className="sr-only"> (added while measuring)</span>}</td>
                        <td className={cell}>{text('feature', 'Feature')}</td>
                        <td className={`${cell} text-center`}>{text('nominal', 'Nominal')}</td>
                        <td className={`${cell} text-center`}>{text('tolerance', 'Tolerance')}</td>
                        <td className={`${cell} text-center`}>{textEditable(i, n) ? <Input aria-label={`Instrument ${L} of ${p.partNo}`} maxLength={100} value={f.instrument} onChange={(e) => setRow(i, n, { instrument: e.target.value })} /> : f.instrument}</td>
                        <td className={`${cell} text-center`}>{textEditable(i, n) ? <Input aria-label={`Instrument ID ${L} of ${p.partNo}`} maxLength={50} value={f.instrumentId} onChange={(e) => setRow(i, n, { instrumentId: e.target.value })} /> : f.instrumentId}</td>
                        <td className={`${cell} text-center`}>
                          {editable
                            ? <Input aria-label={`Reading ${L} of ${p.partNo}`} inputMode="decimal" maxLength={50} value={f.measured ?? ''} onChange={(e) => setRow(i, n, { measured: e.target.value })} />
                            : <span className="font-medium">{f.measured ?? ''}</span>}
                        </td>
                        <td className={`${cell} text-center`}>
                          {judge ? (
                            <Select aria-label={`Pass or fail ${L} of ${p.partNo}`} value={f.judged ?? ''} onChange={(e) => setRow(i, n, { judged: (e.target.value || undefined) as 'PASS' | 'FAIL' | undefined })}>
                              <option value="">Judge…</option><option value="PASS">Pass</option><option value="FAIL">Fail</option>
                            </Select>
                          ) : r ? <Badge tone={RESULT_TONE[r]} dot>{RESULT_LABEL[r]}</Badge> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {editable && (
              <div className="p-2">
                <Button size="sm" variant="ghost" leadingIcon={<Icon.Plus size={12} />} disabled={p.features.length >= 26} onClick={() => setParts((all) => all.map((x, j) => (j === i ? { ...x, features: [...x.features, blankRow()] } : x)))}>Add row to {p.partNo}</Button>
              </div>
            )}
          </fieldset>
        );
      })}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" loading={busy} onClick={() => onSave(payload())}>Save readings</Button>
          <Button size="sm" variant="primary" loading={busy} onClick={() => setConfirming(true)}>Submit</Button>
          <span className="text-xs text-surface-500">Rows left blank are dropped on submitting.</span>
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          open onClose={() => setConfirming(false)} loading={busy}
          onConfirm={() => { setConfirming(false); onSubmit(payload()); }}
          title="Submit the readings?"
          description={`${decisions.map(({ part, d }) => `${part.partNo}: ${d === 'REJECTED' ? (part.ncrRef ? `reject (${part.ncrRef})` : 'reject, an NCR is raised') : d === 'ACCEPTED' ? 'accept' : 'not every row has a result yet'}`).join('. ')}. You sign it as created by you, with today's date; it then no longer changes unless sent back.`}
          confirmLabel="Submit"
        />
      )}
    </section>
  );
}

/** Who has signed the report on screen: Created, Reviewed and Approved on an internal sheet, the Quality Engineer on an external one. */
export function ReportSignatures({ fields, internal }: { fields: Record<string, unknown>; internal: boolean }) {
  const signed = signaturesOf(fields);
  const rows: ReportSignature[] = internal ? ['CREATED', 'REVIEWED', 'APPROVED'] : ['CREATED'];
  return (
    <section aria-label="Signatures">
      <h3 className="text-sm font-semibold text-surface-900 mb-1">Signatures</h3>
      <ul className="text-sm divide-y divide-surface-100 surface-card">
        {rows.map((row) => {
          const s = signed[row];
          return (
            <li key={row} className="flex flex-wrap justify-between gap-2 px-3 py-2">
              <span className="text-surface-700">{internal ? SIGNATURE_LABEL[row] : 'Quality Engineer'}{row === 'REVIEWED' ? ' (a Quality Engineer)' : row === 'APPROVED' ? ' (the Workshop Manager)' : ''}</span>
              {s ? <span><span className="font-medium">{s.by}</span> <span className="text-success-700">Signed off in system</span> <span className="text-surface-500">{formatDateTime(s.at)}</span></span>
                : <span className="text-surface-500">Waiting</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
