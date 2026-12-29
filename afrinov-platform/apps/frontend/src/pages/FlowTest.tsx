// A flow test of water-cooled equipment entered on screen (ADR-089), as the
// pressure test is (ADR-084): one sheet per item of the request, laid out as
// Afrinov's Water Flow Test Report Sheet: the equipment's details from its
// datasheet, the instruments with their calibration, the readings at 50, 75
// and 100 % of rated flow and at 100 % again after the hold (inlet and outlet pressure, so the pressure drop
// is worked out), the hold and the final checks. The test is run on the floor
// on the printed blank sheet and written up by hand; its scan is uploaded, then
// the Quality Engineer enters it as written; each sheet shows Pass or Fail as
// the figures are entered, as the server will decide it. Submitting raises an
// NCR for a failed item, which is tested again alone. Once every item has
// passed, the Quality Engineer, or the Workshop Manager standing in, issues the
// Water Flow Test Certificate, which is signed by hand by whoever tested it, a
// witness for the client and Quality, and its scan uploaded.
import { useState } from 'react';
import { Alert } from '../components/Alert';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Field, Input, Select } from '../components/Field';
import { today } from '../lib/dates';
import { formatDateTime, formatDayOnly } from '../lib/format';
import { certificateScans, type CylinderSignatures, type TestAttempt, type TestCertificate } from '../lib/cylinderTest';
import {
  CALIBRATED, FLOW_CHECKS, FLOW_INSTRUMENTS, FLOW_POINTS, HOLD_MINUTES, REPEAT_TOLERANCE,
  deviationOf, figure, flowSheetOf, judgeFlow, pointResult, pressureDropOf, targetFlow,
  type FlowInstrument, type FlowInstrumentKey, type FlowReading, type FlowSheet,
} from '../lib/flowTest';

const cell = 'border border-surface-200 p-1';

/** Section 1 of the sheet: the equipment's datasheet figures the test is judged against. Shown when preparing it, and in it while open. */
export function FlowDetails({ sheet, onChange, disabled }: { sheet: FlowSheet; onChange: (s: FlowSheet) => void; disabled?: boolean }) {
  const n = sheet.serialNo;
  const field = (k: keyof FlowSheet, label: string, opts: { decimal?: boolean; wide?: boolean; placeholder?: string; help?: string; max?: number } = {}) => (
    <Field label={label} htmlFor={`flow-${n}-${k}`} className={opts.wide ? 'col-span-2' : undefined} help={opts.help}>
      <Input
        id={`flow-${n}-${k}`} inputMode={opts.decimal ? 'decimal' : undefined} maxLength={opts.max ?? (opts.decimal ? 20 : 100)} placeholder={opts.placeholder}
        value={(sheet[k] as string | undefined) ?? ''} disabled={disabled} onChange={(e) => onChange({ ...sheet, [k]: e.target.value })}
      />
    </Field>
  );
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      {field('connectionSize', 'Connection size', { placeholder: 'e.g. DN25', max: 50 })}
      {field('ratedFlow', 'Rated flow (L/min)', { decimal: true })}
      {field('flowTolerance', 'Flow tolerance (± %)', { decimal: true, help: '± 5 % unless the datasheet says otherwise.' })}
      {field('minimumFlow', 'Minimum flow (L/min)', { decimal: true, help: 'Blank if the datasheet gives none.' })}
      {field('testingPressure', 'Testing pressure (bar)', { decimal: true })}
      {field('operatingPressure', 'Operating pressure (bar)', { decimal: true })}
      {field('maxWorkingPressure', 'Max. working pressure (bar)', { decimal: true })}
      {field('maxPressureDrop', 'Max. pressure drop (bar)', { decimal: true, help: 'Allowed at rated flow, inlet less outlet.' })}
      {field('ratedHeatDuty', 'Rated heat duty (kW)', { decimal: true, help: 'Blank if none.' })}
      {field('testWater', 'Test water type', { placeholder: 'e.g. Potable' })}
      {field('testLocation', 'Test location', { wide: true, max: 200 })}
    </div>
  );
}

/** One item's sheet: details, instruments, readings and hold, final checks, with its result as it stands. */
function FlowSheetPanel({ sheet, onChange, editable, showAttempt, testDate }: { sheet: FlowSheet; onChange: (s: FlowSheet) => void; editable: boolean; showAttempt: boolean; testDate: string }) {
  const n = sheet.serialNo;
  const d = !editable;
  const live = judgeFlow(sheet, testDate || today());
  const result = editable ? (live.missing.length > 0 ? null : live.failures.length > 0 ? 'FAIL' : 'PASS') : sheet.result ?? null;
  const failures = editable ? live.failures : sheet.failures ?? [];
  const setInstrument = (k: FlowInstrumentKey, change: Partial<FlowInstrument>) => onChange({ ...sheet, instruments: { ...sheet.instruments, [k]: { idNo: '', range: '', certNo: '', dueDate: '', ...sheet.instruments[k], ...change } } });
  const setReading = (i: number, change: Partial<FlowReading>) => onChange({ ...sheet, readings: sheet.readings.map((r, j) => (j === i ? { ...r, ...change } : r)) });
  const setCheck = (key: string, change: { ok?: boolean | null; remarks?: string }) => onChange({ ...sheet, checks: { ...sheet.checks, [key]: { ok: null, remarks: '', ...sheet.checks[key as keyof typeof sheet.checks], ...change } } });
  const shown = (v: number | null, signed = false) => (v === null ? '' : `${signed && v > 0 ? '+' : ''}${figure(v)}`);
  return (
    <fieldset className="border border-surface-300 rounded" aria-label={`Item ${n}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2 text-sm">
        <span className="font-semibold">{n}</span><span className="text-surface-400" aria-hidden="true">|</span><span>{sheet.description}</span>
        <span className="sm:ml-auto">
          {result === 'PASS' && <Badge tone="success" dot>{!editable && showAttempt && sheet.attempt ? `Pass · attempt ${sheet.attempt}` : 'Pass'}</Badge>}
          {result === 'FAIL' && <Badge tone="danger" dot>{sheet.ncrRef ? `Fail · ${sheet.ncrRef}` : editable ? 'Fail: an NCR is raised on submitting' : 'Fail'}</Badge>}
          {result === null && editable && <span className="text-xs text-surface-500">{live.missing.length} still to fill in</span>}
        </span>
      </div>
      <div className="space-y-3 p-2">
        <section aria-label={`Equipment details of ${n}`}><h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">1. Equipment details</h4><FlowDetails sheet={sheet} onChange={onChange} disabled={d} /></section>
        <section aria-label={`Test instruments of ${n}`}>
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">2. Test instruments</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead className="bg-surface-50 text-surface-600"><tr>
                <th className={`${cell} text-left`}>Instrument</th><th className={cell}>ID / serial no.</th><th className={cell}>Range</th><th className={cell}>Calibration cert. no.</th><th className={cell}>Calibration due</th>
              </tr></thead>
              <tbody>
                {FLOW_INSTRUMENTS.map(([k, label]) => {
                  const i = sheet.instruments[k];
                  const calibrated = CALIBRATED.includes(k);
                  return (
                    <tr key={k}>
                      <td className={cell}>{label}</td>
                      <td className={cell}><Input aria-label={`${n} ${label} ID`} maxLength={100} value={i?.idNo ?? ''} disabled={d} onChange={(e) => setInstrument(k, { idNo: e.target.value })} /></td>
                      <td className={cell}><Input aria-label={`${n} ${label} range`} maxLength={50} value={i?.range ?? ''} disabled={d} onChange={(e) => setInstrument(k, { range: e.target.value })} /></td>
                      <td className={cell}>{calibrated ? <Input aria-label={`${n} ${label} calibration certificate`} maxLength={100} value={i?.certNo ?? ''} disabled={d} onChange={(e) => setInstrument(k, { certNo: e.target.value })} /> : <span className="text-surface-500">N/A</span>}</td>
                      <td className={cell}>{calibrated ? <Input type="date" aria-label={`${n} ${label} calibration due`} value={i?.dueDate ?? ''} disabled={d} onChange={(e) => setInstrument(k, { dueDate: e.target.value })} /> : <span className="text-surface-500">N/A</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        <section aria-label={`Flow test results of ${n}`}>
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">3. Flow test results</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead className="bg-surface-50 text-surface-600"><tr>
                <th className={`${cell} text-left`}>Test point</th><th className={cell}>Inlet (bar)</th><th className={cell}>Outlet (bar)</th><th className={cell}>Drop (bar)</th>
                <th className={cell}>Target (L/min)</th><th className={cell}>Measured (L/min)</th><th className={cell}>Deviation %</th><th className={cell}>Temp. °C</th><th className={cell}>Result</th>
              </tr></thead>
              <tbody>
                {FLOW_POINTS.map((p, i) => {
                  const r = sheet.readings[i]!;
                  const pr = pointResult(sheet, i);
                  return (
                    <tr key={p.label}>
                      <td className={`${cell} whitespace-nowrap`}>{p.label}</td>
                      <td className={cell}><Input aria-label={`${n} point ${i + 1} inlet pressure`} inputMode="decimal" maxLength={20} value={r.inletPressure} disabled={d} onChange={(e) => setReading(i, { inletPressure: e.target.value })} /></td>
                      <td className={cell}><Input aria-label={`${n} point ${i + 1} outlet pressure`} inputMode="decimal" maxLength={20} value={r.outletPressure} disabled={d} onChange={(e) => setReading(i, { outletPressure: e.target.value })} /></td>
                      <td className={`${cell} text-center`}>{shown(pressureDropOf(sheet, i))}</td>
                      <td className={`${cell} text-center text-surface-600`}>{shown(targetFlow(sheet, i))}</td>
                      <td className={cell}><Input aria-label={`${n} point ${i + 1} measured flow`} inputMode="decimal" maxLength={20} value={r.measuredFlow} disabled={d} onChange={(e) => setReading(i, { measuredFlow: e.target.value })} /></td>
                      <td className={`${cell} text-center`}>{shown(deviationOf(sheet, i), true)}</td>
                      <td className={cell}><Input aria-label={`${n} point ${i + 1} water temperature`} inputMode="decimal" maxLength={20} value={r.waterTemp} disabled={d} onChange={(e) => setReading(i, { waterTemp: e.target.value })} /></td>
                      <td className={`${cell} text-center ${pr === 'FAIL' ? 'text-danger-700 font-semibold' : pr === 'PASS' ? 'text-success-700' : ''}`}>{pr ?? ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-2">
            <Field label="Held (min)" htmlFor={`flow-${n}-hold`} help={`At least ${HOLD_MINUTES} min at rated flow.`}><Input id={`flow-${n}-hold`} inputMode="decimal" maxLength={20} value={sheet.hold.minutes} disabled={d} onChange={(e) => onChange({ ...sheet, hold: { ...sheet.hold, minutes: e.target.value } })} /></Field>
            <Field label="Start" htmlFor={`flow-${n}-start`}><Input id={`flow-${n}-start`} maxLength={20} placeholder="09:00" value={sheet.hold.start} disabled={d} onChange={(e) => onChange({ ...sheet, hold: { ...sheet.hold, start: e.target.value } })} /></Field>
            <Field label="End" htmlFor={`flow-${n}-end`}><Input id={`flow-${n}-end`} maxLength={20} placeholder="09:15" value={sheet.hold.end} disabled={d} onChange={(e) => onChange({ ...sheet, hold: { ...sheet.hold, end: e.target.value } })} /></Field>
          </div>
          <p className="text-xs text-surface-500 mt-1">Point 4 repeats point 3 after the hold and must be within {REPEAT_TOLERANCE} % of it. The drop is the inlet less the outlet pressure.</p>
        </section>
        <section aria-label={`Final test inspection of ${n}`}>
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">4. Final test inspection</h4>
          <table className="w-full text-sm border-collapse">
            <thead className="bg-surface-50 text-surface-600"><tr><th className={`${cell} text-left`}>Final check</th><th className={`${cell} w-28`}>Result</th><th className={cell}>Remarks</th></tr></thead>
            <tbody>
              {FLOW_CHECKS.map(([key, label]) => {
                const c = sheet.checks[key];
                return (
                  <tr key={key}>
                    <td className={cell}>{label}</td>
                    <td className={cell}>
                      <Select aria-label={`${n} ${label}`} value={c?.ok === true ? 'yes' : c?.ok === false ? 'no' : ''} disabled={d} onChange={(e) => setCheck(key, { ok: e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null })}>
                        <option value="">—</option><option value="yes">YES</option><option value="no">NO</option>
                      </Select>
                    </td>
                    <td className={cell}><Input aria-label={`${n} ${label} remarks`} maxLength={200} value={c?.remarks ?? ''} disabled={d} onChange={(e) => setCheck(key, { remarks: e.target.value })} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        {failures.length > 0 && <p className="text-sm text-danger-700">Fails: {failures.join('; ')}.</p>}
      </div>
    </fieldset>
  );
}

interface SheetFile { id: string; fileName: string; signedCopy?: boolean }

/**
 * The flow test as entered: the handwritten sheet of the attempt, the technician, the date, each item's sheet; Save and
 * Submit while open; the certificate once every item has passed.
 */
export function FlowPanel({ fields, editable, busy, onSave, onSubmit, files = [], onUploadSheet, onOpenFile, canIssue = false, onIssue }: {
  fields: Record<string, unknown>; editable: boolean; busy: boolean;
  onSave: (data: Record<string, unknown>) => void; onSubmit: (data: Record<string, unknown>) => void;
  files?: SheetFile[];
  onUploadSheet?: (file: File) => void;
  onOpenFile?: (file: SheetFile) => void;
  canIssue?: boolean;
  onIssue?: () => void;
}) {
  const [issuing, setIssuing] = useState(false);
  const [sheets, setSheets] = useState<FlowSheet[]>(() => ((fields.sheets as Array<Parameters<typeof flowSheetOf>[0]> | undefined) ?? []).map(flowSheetOf));
  const [technician, setTechnician] = useState((fields.technician as string | null) ?? '');
  const [testDate, setTestDate] = useState((fields.testDate as string | null) ?? '');
  const [confirming, setConfirming] = useState(false);
  const sig = (fields.signatures ?? {}) as CylinderSignatures;
  const attempts = (fields.attempts as TestAttempt[] | undefined) ?? [];
  const data = () => ({ sheets, technician: technician.trim() || null, testDate: testDate || null });
  const testing = sheets.filter((s) => s.result !== 'PASS');
  const judged = testing.map((s) => ({ s, ...judgeFlow(s, testDate || today()) }));
  const missing = judged.flatMap((j) => j.missing);
  const next = attempts.length + 1;
  const certificate = (fields.certificate as TestCertificate | undefined) ?? null;
  const withAttempts = new Set(attempts.flatMap((a) => a.sheetFiles ?? []));
  const byId = new Map(files.map((f) => [f.id, f]));
  const waitingSheets = files.filter((f) => f.signedCopy && !withAttempts.has(f.id));
  const signedCertificate = certificateScans(fields, files).at(-1) ?? null;
  const fileLink = (f: SheetFile) => (onOpenFile ? <button key={f.id} type="button" className="underline text-left" onClick={() => onOpenFile(f)}>{f.fileName}</button> : <span key={f.id}>{f.fileName}</span>);
  return (
    <section aria-label="Flow test" className="space-y-3">
      <h3 className="text-sm font-semibold text-surface-900">Flow test{editable && attempts.length > 0 ? `, attempt ${next}` : ''}</h3>
      {editable && attempts.length > 0 && (
        <Alert tone="warning" title={`Retest of ${testing.map((s) => s.serialNo).join(', ')}`}>
          Attempt {attempts.length} failed. Repeat the whole test of what failed, from its own handwritten sheet; {sheets.length > testing.length ? 'what passed keeps its result. ' : ''}{"A failure again goes on the item's NCR. The certificate is issued once every item has passed."}
        </Alert>
      )}
      {(editable || onUploadSheet) && (
        <section aria-label="Handwritten sheet" className="rounded border border-surface-200 bg-surface-50 p-2 text-sm space-y-1">
          <h4 className="text-xs font-semibold uppercase text-surface-600">Handwritten sheet of attempt {next}</h4>
          {waitingSheets.length > 0
            ? <p className="flex flex-wrap gap-x-2">{waitingSheets.map(fileLink)}<span className="text-surface-500">· enter its figures as written, then submit.</span></p>
            : <p className="text-surface-600">Print the blank Water Flow Test Report Sheet for the floor; once the test is written up and signed by hand, upload its scan here, then enter its figures as written.</p>}
          {onUploadSheet && (
            <label className="inline-flex items-center">
              <span className="btn-secondary btn-sm cursor-pointer">Upload handwritten sheet</span>
              <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Upload handwritten sheet" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadSheet(f); e.target.value = ''; }} />
            </label>
          )}
        </section>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Prepared by (tester)" htmlFor="flow-tech" required={editable} className="sm:col-span-2">
          <Input id="flow-tech" maxLength={200} value={technician} disabled={!editable} onChange={(e) => setTechnician(e.target.value)} placeholder="The tester's name, as on the sheet" />
        </Field>
        <Field label="Date of the test" htmlFor="flow-date" help="An instrument must be within its calibration on this day."><Input id="flow-date" type="date" value={testDate} disabled={!editable} onChange={(e) => setTestDate(e.target.value)} /></Field>
      </div>
      {sheets.map((s, i) => <FlowSheetPanel key={s.serialNo} sheet={s} testDate={testDate} editable={editable && s.result !== 'PASS'} showAttempt={attempts.length > 1 || (editable && attempts.length > 0)} onChange={(x) => setSheets((all) => all.map((y, j) => (j === i ? x : y)))} />)}
      {attempts.length > 0 && (
        <section aria-label="Attempts">
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">Attempts</h4>
          <ol className="text-sm divide-y divide-surface-100 surface-card">
            {attempts.map((a) => (
              <li key={a.number} className="px-3 py-2">
                <div className="flex flex-wrap gap-x-2"><span className="font-medium">Attempt {a.number}</span><span className="text-surface-500">{a.testDate ? formatDayOnly(a.testDate) : ''} · tested by {a.technician} · verified by {a.verified.by}</span></div>
                {(a.sheetFiles ?? []).length > 0 && <div className="flex flex-wrap gap-x-2 text-xs"><span className="text-surface-500">Handwritten sheet:</span>{(a.sheetFiles ?? []).flatMap((id) => { const f = byId.get(id); return f ? [fileLink(f)] : []; })}</div>}
                <ul className="mt-1 space-y-0.5">
                  {a.sheets.map((s) => (
                    <li key={s.serialNo} className={s.result === 'FAIL' ? 'text-danger-700' : 'text-success-700'}>
                      {s.serialNo}: {s.result === 'FAIL' ? `fail${s.ncrRef ? `, ${s.ncrRef}` : ''}${s.failures?.length ? ` (${s.failures.join('; ')})` : ''}` : 'pass'}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      )}
      <section aria-label="Test approval">
        <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">Test approval</h4>
        <ul className="text-sm divide-y divide-surface-100 surface-card">
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Prepared by (tester)</span><span>{sig.technician ? <><span className="font-medium">{sig.technician.name}</span> <span className="text-surface-500">{sig.technician.on}</span></> : <span className="text-surface-500">On submitting</span>}</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Witnessed by (client or third party)</span><span className="text-surface-500">Signed in ink on the handwritten sheet</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Approved by (QA / QC)</span><span>{sig.verified ? <><span className="font-medium">{sig.verified.by}</span> <span className="text-success-700">Signed off in system</span> <span className="text-surface-500">{formatDateTime(sig.verified.at)}</span></> : <span className="text-surface-500">On submitting</span>}</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2">
            <span className="text-surface-700">Certificate</span>
            <span>{certificate
              ? <><span className="font-medium">{certificate.number}</span> <span className="text-surface-600">issued by {certificate.by}{certificate.as === 'WORKSHOP_MANAGER' ? ', Workshop Manager for Quality' : ''}</span> <span className="text-surface-500">{formatDateTime(certificate.issuedAt)}</span>{' · '}{signedCertificate ? <>signed copy {fileLink(signedCertificate)}</> : <span className="text-warning-700">to be signed by hand, then its scan uploaded</span>}</>
              : <span className="text-surface-500">Issued once every item has passed</span>}</span>
          </li>
        </ul>
      </section>
      {canIssue && onIssue && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" loading={busy} onClick={() => setIssuing(true)}>Issue certificate</Button>
          <span className="text-xs text-surface-500">Every item has passed: issue the certificate, then print it to be signed by hand. It goes in the data pack before the handwritten sheets.</span>
        </div>
      )}
      {issuing && onIssue && (
        <ConfirmDialog
          open onClose={() => setIssuing(false)} loading={busy}
          onConfirm={() => { setIssuing(false); onIssue(); }}
          title="Issue the flow test certificate?"
          description="It is numbered and dated today, and the test closes. Then print it: it is signed by whoever tested the equipment, a witness for the client or a third party, and Quality, and its signed scan is uploaded for the data pack."
          confirmLabel="Issue certificate"
        />
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" loading={busy} onClick={() => onSave(data())}>Save results</Button>
          <Button size="sm" variant="primary" loading={busy} disabled={waitingSheets.length === 0 || missing.length > 0 || !technician.trim()} onClick={() => setConfirming(true)}>Submit</Button>
          {waitingSheets.length === 0 && <span className="text-xs text-surface-500">Upload the handwritten sheet of attempt {next} first: its figures are entered from it.</span>}
          {missing.length === 0 && !technician.trim() && <span className="text-xs text-surface-500">Give the name of the tester, as on the sheet.</span>}
          {missing.length > 0 && <span className="text-xs text-surface-500">Still to fill in: {missing.slice(0, 2).join('; ')}{missing.length > 2 ? `; and ${missing.length - 2} more` : ''}.</span>}
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          open onClose={() => setConfirming(false)} loading={busy}
          onConfirm={() => { setConfirming(false); onSubmit(data()); }}
          title="Submit the test?"
          description={`${judged.map(({ s, missing: m, failures }) => `${s.serialNo}: ${m.length ? 'not complete' : failures.length ? (s.ncrRef ? `fail (${s.ncrRef})` : 'fail, an NCR is raised') : 'pass'}`).join('. ')}. You sign attempt ${next} as approved by Quality, with today's date. ${judged.some((j) => j.failures.length > 0) ? 'What fails is tested again, from a new handwritten sheet.' : 'Then the certificate can be issued.'}`}
          confirmLabel="Submit"
        />
      )}
    </section>
  );
}
