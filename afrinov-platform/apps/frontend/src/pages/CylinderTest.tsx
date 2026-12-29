// A pressure test entered on screen (ADR-065, ADR-067): one sheet per item of
// the request, and for each the Quality Engineer picks the test it takes, on
// Afrinov's sheet for it: a single or double acting cylinder test (the
// Hydraulic Cylinder Test Report Sheet: the cylinder's details, the stroke test,
// the static pressure test and the final checks) or a mechanical seal test (the
// Mechanical Seal Test Report Sheet: the seal's details, the water pressure test
// and its final checks). The test is run on the floor on the printed blank
// sheet and written up by hand (ADR-084); its scan is uploaded, then the
// Quality Engineer enters it as written, N/A included where the sheet says N/A
// for a leakage or a pressure drop, and types the technician's name; each
// sheet shows Pass or Fail as the figures are entered, as the server will
// decide it. Submitting signs it as verified by Quality and raises an NCR for a
// failed item. Each submission is an attempt (ADR-072), with its own
// handwritten sheet: a failed item is tested again, alone, the items that
// passed keeping their result, until every item has passed. Then the Quality
// Engineer, or the Workshop Manager standing in, issues the Pressure Test
// Certificate, which numbers it and closes the test; it is then printed, signed
// by hand by the Workshop Manager and the Quality Engineer, and its scan uploaded.
import { useState } from 'react';
import { Alert } from '../components/Alert';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Field, Input, Select } from '../components/Field';
import { formatDate, formatDateTime } from '../lib/format';
import { forQualityLabel } from '../lib/quality';
import {
  NOT_APPLICABLE, TEST_TYPES, TEST_TYPE_LABEL, certificateScans, checksOf, dropNotApplicable, judge, sheetOf,
  type CylinderSignatures, type Leakage, type StrokeCycle, type TestAttempt, type TestCertificate, type TestSheet, type TestType, type WaterTest,
} from '../lib/cylinderTest';

const cell = 'border border-surface-200 p-1';
type YesNo = boolean | null | undefined;
const ynValue = (v: YesNo | 'NA') => (v === true ? 'yes' : v === false ? 'no' : v === 'NA' ? 'na' : '');
const ynOf = (v: string): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null);

/** A Yes/No choice, blank until chosen. */
function YesNoSelect({ id, label, value, onChange, disabled, yes = 'Yes', no = 'No' }: { id?: string; label: string; value: YesNo; onChange: (v: boolean | null) => void; disabled?: boolean; yes?: string; no?: string }) {
  return (
    <Select id={id} aria-label={label} value={ynValue(value)} disabled={disabled} onChange={(e) => onChange(ynOf(e.target.value))}>
      <option value="">—</option><option value="yes">{yes}</option><option value="no">{no}</option>
    </Select>
  );
}

/** A cylinder's leakage as the handwritten sheet writes it: Yes, No or N/A (ADR-084). */
function LeakageSelect({ id, label, value, onChange, disabled }: { id?: string; label: string; value: Leakage | undefined; onChange: (v: Leakage) => void; disabled?: boolean }) {
  return (
    <Select id={id} aria-label={label} value={ynValue(value)} disabled={disabled} onChange={(e) => onChange(e.target.value === 'na' ? 'NA' : ynOf(e.target.value))}>
      <option value="">—</option><option value="yes">Yes</option><option value="no">No</option><option value="na">N/A</option>
    </Select>
  );
}

/**
 * The test picked for the item and its details: section 1 of its sheet, the cylinder's or the seal's. Shown when
 * preparing the test, and in it while open.
 */
export function CylinderDetails({ sheet, onChange, disabled }: { sheet: TestSheet; onChange: (s: TestSheet) => void; disabled?: boolean }) {
  const set = (k: keyof TestSheet) => (e: { target: { value: string } }) => onChange({ ...sheet, [k]: e.target.value });
  const n = sheet.serialNo;
  const seal = sheet.testType === 'MECHANICAL_SEAL';
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <Field label="Test" htmlFor={`cyl-${n}-type`} className="col-span-2">
        <Select id={`cyl-${n}-type`} value={sheet.testType} disabled={disabled} onChange={(e) => onChange({ ...sheet, testType: e.target.value as TestType })}>
          {TEST_TYPES.map((t) => <option key={t} value={t}>{TEST_TYPE_LABEL[t]}</option>)}
        </Select>
      </Field>
      {seal ? (
        <>
          <Field label="Seal type" htmlFor={`cyl-${n}-seal`} className="col-span-2"><Input id={`cyl-${n}-seal`} maxLength={100} value={sheet.sealType} disabled={disabled} onChange={set('sealType')} placeholder="e.g. Mechanical seal 3AG-01" /></Field>
          <Field label="Test pressure (bar)" htmlFor={`cyl-${n}-tp`}><Input id={`cyl-${n}-tp`} inputMode="decimal" maxLength={20} value={sheet.testPressure} disabled={disabled} onChange={set('testPressure')} /></Field>
          <Field label="Test medium" htmlFor={`cyl-${n}-medium`}><Input id={`cyl-${n}-medium`} maxLength={100} value={sheet.testMedium} disabled={disabled} onChange={set('testMedium')} placeholder="e.g. Water" /></Field>
        </>
      ) : (
        <>
          <Field label="Bore diameter (mm)" htmlFor={`cyl-${n}-bore`}><Input id={`cyl-${n}-bore`} inputMode="decimal" maxLength={20} value={sheet.bore} disabled={disabled} onChange={set('bore')} /></Field>
          <Field label="Rod diameter (mm)" htmlFor={`cyl-${n}-rod`}><Input id={`cyl-${n}-rod`} inputMode="decimal" maxLength={20} value={sheet.rod} disabled={disabled} onChange={set('rod')} /></Field>
          <Field label="Stroke length (mm)" htmlFor={`cyl-${n}-stroke`}><Input id={`cyl-${n}-stroke`} inputMode="decimal" maxLength={20} value={sheet.stroke} disabled={disabled} onChange={set('stroke')} /></Field>
          <Field label="Operating pressure (bar)" htmlFor={`cyl-${n}-op`}><Input id={`cyl-${n}-op`} inputMode="decimal" maxLength={20} value={sheet.operatingPressure} disabled={disabled} onChange={set('operatingPressure')} /></Field>
          <Field label="Test pressure (bar)" htmlFor={`cyl-${n}-tp`}><Input id={`cyl-${n}-tp`} inputMode="decimal" maxLength={20} value={sheet.testPressure} disabled={disabled} onChange={set('testPressure')} /></Field>
          <Field label="Hydraulic fluid" htmlFor={`cyl-${n}-fluid`} className="col-span-2"><Input id={`cyl-${n}-fluid`} maxLength={100} value={sheet.hydraulicFluid} disabled={disabled} onChange={set('hydraulicFluid')} placeholder="e.g. ISO VG 46" /></Field>
        </>
      )}
    </div>
  );
}

/** A cylinder's stroke cycles and static pressure test: sections 2 and 3 of the Hydraulic Cylinder Test Report Sheet. */
function CylinderSections({ sheet, onChange, d }: { sheet: TestSheet; onChange: (s: TestSheet) => void; d: boolean }) {
  const n = sheet.serialNo;
  const double = sheet.testType === 'DOUBLE_ACTING';
  const setCycle = (i: number, change: Partial<StrokeCycle>) => onChange({ ...sheet, cycles: sheet.cycles.map((c, j) => (j === i ? { ...c, ...change } : c)) });
  const setStatic = (change: Partial<TestSheet['staticTest']>) => onChange({ ...sheet, staticTest: { ...sheet.staticTest, ...change } });
  const dropNa = dropNotApplicable(sheet.staticTest.pressureDrop);
  return (
    <>
      <section aria-label={`Stroke test of ${n}`}>
        <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">2. Stroke test – {double ? 'double' : 'single'} acting cylinder</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead className="bg-surface-50 text-surface-600"><tr>
              <th className={`${cell} w-12`}>Cycle</th><th className={cell}>Extend pressure (bar)</th><th className={cell}>Stroke achieved (mm)</th><th className={`${cell} w-24`}>Leakage</th>
              <th className={cell}>Remarks</th>
            </tr></thead>
            <tbody>
              {sheet.cycles.map((c, i) => (
                <tr key={i}>
                  <td className={`${cell} text-center text-surface-600`}>{i + 1}</td>
                  <td className={cell}><Input aria-label={`${n} cycle ${i + 1} extend pressure`} inputMode="decimal" maxLength={20} value={c.extendPressure} disabled={d} onChange={(e) => setCycle(i, { extendPressure: e.target.value })} /></td>
                  <td className={cell}><Input aria-label={`${n} cycle ${i + 1} stroke achieved`} inputMode="decimal" maxLength={20} value={c.strokeAchieved} disabled={d} onChange={(e) => setCycle(i, { strokeAchieved: e.target.value })} /></td>
                  <td className={cell}><LeakageSelect label={`${n} cycle ${i + 1} leakage`} value={c.leakage} disabled={d} onChange={(v) => setCycle(i, { leakage: v })} /></td>
                  <td className={cell}><Input aria-label={`${n} cycle ${i + 1} remarks`} maxLength={200} value={c.remarks} disabled={d} onChange={(e) => setCycle(i, { remarks: e.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section aria-label={`Static pressure test of ${n}`}>
        <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">3. Static pressure test – {double ? 'double' : 'single'} acting cylinder</h4>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <Field label="Test pressure (bar)" htmlFor={`cyl-${n}-st-tp`}><Input id={`cyl-${n}-st-tp`} inputMode="decimal" maxLength={20} value={sheet.staticTest.testPressure} disabled={d} onChange={(e) => setStatic({ testPressure: e.target.value })} /></Field>
          <Field label="Hold time" htmlFor={`cyl-${n}-st-hold`}><Input id={`cyl-${n}-st-hold`} maxLength={30} placeholder="e.g. 20 min" value={sheet.staticTest.holdTime} disabled={d} onChange={(e) => setStatic({ holdTime: e.target.value })} /></Field>
          <Field label="Pressure drop (bar)" htmlFor={`cyl-${n}-st-drop`} help="0 if none: any drop fails it. N/A if the sheet says N/A.">
            <div className="flex items-center gap-2">
              <Input
                id={`cyl-${n}-st-drop`} inputMode="decimal" maxLength={20} disabled={d || dropNa}
                value={dropNa ? '' : sheet.staticTest.pressureDrop} placeholder={dropNa ? NOT_APPLICABLE : undefined}
                onChange={(e) => setStatic({ pressureDrop: e.target.value })}
              />
              <label className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
                <input type="checkbox" checked={dropNa} disabled={d} aria-label={`${n} pressure drop N/A`} onChange={(e) => setStatic({ pressureDrop: e.target.checked ? NOT_APPLICABLE : '' })} />N/A
              </label>
            </div>
          </Field>
          <Field label="Leakage" htmlFor={`cyl-${n}-st-leak`}><LeakageSelect id={`cyl-${n}-st-leak`} label={`${n} static test leakage`} value={sheet.staticTest.leakage} disabled={d} onChange={(v) => setStatic({ leakage: v })} /></Field>
          <Field label="Rod movement" htmlFor={`cyl-${n}-st-rod`}>
            <Select id={`cyl-${n}-st-rod`} value={sheet.staticTest.rodMovement ?? ''} disabled={d} onChange={(e) => setStatic({ rodMovement: (e.target.value || null) as 'SMOOTH' | 'NOT_SMOOTH' | null })}>
              <option value="">—</option><option value="SMOOTH">Smooth</option><option value="NOT_SMOOTH">Not smooth</option>
            </Select>
          </Field>
        </div>
      </section>
    </>
  );
}

/** A seal's water pressure test: section 2 of the Mechanical Seal Test Report Sheet (ADR-067). */
function SealSection({ sheet, onChange, d }: { sheet: TestSheet; onChange: (s: TestSheet) => void; d: boolean }) {
  const n = sheet.serialNo;
  const setWater = (change: Partial<WaterTest>) => onChange({ ...sheet, waterTest: { ...sheet.waterTest, ...change } });
  return (
    <section aria-label={`Water pressure test of ${n}`}>
      <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">2. Water pressure test – mechanical seal</h4>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Field label="Test pressure (bar)" htmlFor={`cyl-${n}-wt-tp`}><Input id={`cyl-${n}-wt-tp`} inputMode="decimal" maxLength={20} value={sheet.waterTest.testPressure} disabled={d} onChange={(e) => setWater({ testPressure: e.target.value })} /></Field>
        <Field label="Hold time (min)" htmlFor={`cyl-${n}-wt-hold`}><Input id={`cyl-${n}-wt-hold`} inputMode="decimal" maxLength={20} value={sheet.waterTest.holdTime} disabled={d} onChange={(e) => setWater({ holdTime: e.target.value })} /></Field>
        <Field label="Leakage" htmlFor={`cyl-${n}-wt-leak`} help="Any leak fails it."><YesNoSelect id={`cyl-${n}-wt-leak`} label={`${n} water test leakage`} value={sheet.waterTest.leakage} disabled={d} onChange={(v) => setWater({ leakage: v })} /></Field>
        <Field label="Remarks" htmlFor={`cyl-${n}-wt-rem`}><Input id={`cyl-${n}-wt-rem`} maxLength={200} value={sheet.waterTest.remarks} disabled={d} onChange={(e) => setWater({ remarks: e.target.value })} /></Field>
      </div>
    </section>
  );
}

/** One item's sheet: its test and details, the test's sections and final checks, with its result as it stands, and the attempt it was decided in once retested. */
function SheetPanel({ sheet, onChange, editable, showAttempt }: { sheet: TestSheet; onChange: (s: TestSheet) => void; editable: boolean; showAttempt: boolean }) {
  const n = sheet.serialNo;
  const seal = sheet.testType === 'MECHANICAL_SEAL';
  const setCheck = (key: string, change: { ok?: boolean | null; remarks?: string }) => onChange({ ...sheet, checks: { ...sheet.checks, [key]: { ok: null, remarks: '', ...sheet.checks[key as keyof typeof sheet.checks], ...change } } });
  const live = judge(sheet);
  const result = editable ? (live.missing.length > 0 ? null : live.failures.length > 0 ? 'FAIL' : 'PASS') : sheet.result ?? null;
  const failures = editable ? live.failures : sheet.failures ?? [];
  const d = !editable;
  return (
    <fieldset className="border border-surface-300 rounded" aria-label={`Item ${n}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2 text-sm">
        <span className="font-semibold">{n}</span><span className="text-surface-400" aria-hidden="true">|</span><span>{sheet.description}</span>
        <span className="text-surface-500">· {TEST_TYPE_LABEL[sheet.testType]}</span>
        <span className="sm:ml-auto">
          {result === 'PASS' && <Badge tone="success" dot>{!editable && showAttempt && sheet.attempt ? `Pass · attempt ${sheet.attempt}` : 'Pass'}</Badge>}
          {result === 'FAIL' && <Badge tone="danger" dot>{sheet.ncrRef ? `Fail · ${sheet.ncrRef}` : editable ? 'Fail: an NCR is raised on submitting' : 'Fail'}</Badge>}
          {result === null && editable && <span className="text-xs text-surface-500">{live.missing.length} still to fill in</span>}
        </span>
      </div>
      <div className="space-y-3 p-2">
        <section aria-label={`${seal ? 'Seal' : 'Cylinder'} details of ${n}`}><h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">1. {seal ? 'Seal' : 'Cylinder'} details</h4><CylinderDetails sheet={sheet} onChange={onChange} disabled={d} /></section>
        {seal ? <SealSection sheet={sheet} onChange={onChange} d={d} /> : <CylinderSections sheet={sheet} onChange={onChange} d={d} />}
        <section aria-label={`Final test inspection of ${n}`}>
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">{seal ? 3 : 4}. Final test inspection</h4>
          <table className="w-full text-sm border-collapse">
            <thead className="bg-surface-50 text-surface-600"><tr><th className={`${cell} text-left`}>Final check</th><th className={`${cell} w-28`}>Result</th><th className={cell}>Remarks</th></tr></thead>
            <tbody>
              {checksOf(sheet.testType).map(([key, label]) => (
                <tr key={key}>
                  <td className={cell}>{label}</td>
                  <td className={cell}><YesNoSelect label={`${n} ${label}`} value={sheet.checks[key]?.ok} disabled={d} yes="YES" no="NO" onChange={(v) => setCheck(key, { ok: v })} /></td>
                  <td className={cell}><Input aria-label={`${n} ${label} remarks`} maxLength={200} value={sheet.checks[key]?.remarks ?? ''} disabled={d} onChange={(e) => setCheck(key, { remarks: e.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {failures.length > 0 && <p className="text-sm text-danger-700">Fails: {failures.join('; ')}.</p>}
      </div>
    </fieldset>
  );
}

/** A file of the record, as the handwritten sheets are listed. */
interface SheetFile { id: string; fileName: string; signedCopy?: boolean }

/**
 * The test as entered: the handwritten sheet of the attempt (ADR-084), the technician, the date, each item's sheet;
 * Save and Submit while open; the certificate once every item has passed.
 */
export function CylinderPanel({ fields, editable, busy, onSave, onSubmit, files = [], onUploadSheet, onOpenFile, canIssue = false, onIssue }: {
  fields: Record<string, unknown>; editable: boolean; busy: boolean;
  onSave: (data: Record<string, unknown>) => void; onSubmit: (data: Record<string, unknown>) => void;
  /** The record's files: its handwritten sheets are its signed copies (ADR-084). */
  files?: SheetFile[];
  /** Uploads the handwritten sheet of the attempt being entered; given while the test is open to whoever may. */
  onUploadSheet?: (file: File) => void;
  onOpenFile?: (file: SheetFile) => void;
  canIssue?: boolean;
  onIssue?: () => void;
}) {
  const [issuing, setIssuing] = useState(false);
  const [sheets, setSheets] = useState<TestSheet[]>(() => ((fields.sheets as Array<Parameters<typeof sheetOf>[0]> | undefined) ?? []).map(sheetOf));
  const [technician, setTechnician] = useState((fields.technician as string | null) ?? '');
  const [testDate, setTestDate] = useState((fields.testDate as string | null) ?? '');
  const [confirming, setConfirming] = useState(false);
  const sig = (fields.signatures ?? {}) as CylinderSignatures;
  const attempts = (fields.attempts as TestAttempt[] | undefined) ?? [];
  const data = () => ({ sheets, technician: technician.trim() || null, testDate: testDate || null });
  // ADR-072: while open, an item that passed in an earlier attempt is kept as it passed; the rest are tested in this one.
  const testing = sheets.filter((s) => s.result !== 'PASS');
  const judged = testing.map((s) => ({ s, ...judge(s) }));
  const missing = judged.flatMap((j) => j.missing);
  const next = attempts.length + 1;
  const certificate = (fields.certificate as TestCertificate | undefined) ?? null;
  // ADR-084: the handwritten sheets, each attempt's, and those uploaded for the attempt being entered.
  const withAttempts = new Set(attempts.flatMap((a) => a.sheetFiles ?? []));
  const byId = new Map(files.map((f) => [f.id, f]));
  const waitingSheets = files.filter((f) => f.signedCopy && !withAttempts.has(f.id));
  // Once issued, the certificate signed by hand: its latest scan is what goes in the data pack.
  const signedCertificate = certificateScans(fields, files).at(-1) ?? null;
  const fileLink = (f: SheetFile) => (onOpenFile ? <button key={f.id} type="button" className="underline text-left" onClick={() => onOpenFile(f)}>{f.fileName}</button> : <span key={f.id}>{f.fileName}</span>);
  return (
    <section aria-label="Pressure test" className="space-y-3">
      <h3 className="text-sm font-semibold text-surface-900">Pressure test{editable && attempts.length > 0 ? `, attempt ${next}` : ''}</h3>
      {editable && attempts.length > 0 && (
        <Alert tone="warning" title={`Retest of ${testing.map((s) => s.serialNo).join(', ')}`}>
          Attempt {attempts.length} failed. Enter the retest of what failed, from its own handwritten sheet; {sheets.length > testing.length ? 'what passed keeps its result. ' : ''}{"A failure again goes on the item's NCR. The certificate is issued once every item has passed."}
        </Alert>
      )}
      {(editable || onUploadSheet) && (
        <section aria-label="Handwritten sheet" className="rounded border border-surface-200 bg-surface-50 p-2 text-sm space-y-1">
          <h4 className="text-xs font-semibold uppercase text-surface-600">Handwritten sheet of attempt {next}</h4>
          {waitingSheets.length > 0
            ? <p className="flex flex-wrap gap-x-2">{waitingSheets.map(fileLink)}<span className="text-surface-500">· enter its figures as written, then submit.</span></p>
            : <p className="text-surface-600">Print the blank test sheet for the floor; once the test is written up and signed by hand, upload its scan here, then enter its figures as written.</p>}
          {onUploadSheet && (
            <label className="inline-flex items-center">
              <span className="btn-secondary btn-sm cursor-pointer">Upload handwritten sheet</span>
              <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Upload handwritten sheet" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadSheet(f); e.target.value = ''; }} />
            </label>
          )}
        </section>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Tested by (technician)" htmlFor="cyl-tech" required={editable} className="sm:col-span-2">
          <Input id="cyl-tech" maxLength={200} value={technician} disabled={!editable} onChange={(e) => setTechnician(e.target.value)} placeholder="The technician's name, as on the sheet" />
        </Field>
        <Field label="Date of the test" htmlFor="cyl-date"><Input id="cyl-date" type="date" value={testDate} disabled={!editable} onChange={(e) => setTestDate(e.target.value)} /></Field>
      </div>
      {sheets.map((s, i) => <SheetPanel key={s.serialNo} sheet={s} editable={editable && s.result !== 'PASS'} showAttempt={attempts.length > 1 || (editable && attempts.length > 0)} onChange={(x) => setSheets((all) => all.map((y, j) => (j === i ? x : y)))} />)}
      {(attempts.length > 0) && (
        <section aria-label="Attempts">
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">Attempts</h4>
          <ol className="text-sm divide-y divide-surface-100 surface-card">
            {attempts.map((a) => (
              <li key={a.number} className="px-3 py-2">
                <div className="flex flex-wrap gap-x-2"><span className="font-medium">Attempt {a.number}</span><span className="text-surface-500">{a.testDate ? formatDate(a.testDate) : ''} · tested by {a.technician} · verified by {a.verified.by}</span></div>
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
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Tested by (technician)</span><span>{sig.technician ? <><span className="font-medium">{sig.technician.name}</span> <span className="text-surface-500">{sig.technician.on}</span></> : <span className="text-surface-500">On submitting</span>}</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Verified by (Quality)</span><span>{sig.verified ? <><span className="font-medium">{sig.verified.by}</span> <span className="text-success-700">Signed off in system</span> <span className="text-surface-500">{formatDateTime(sig.verified.at)}</span></> : <span className="text-surface-500">On submitting</span>}</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Approved for release (Workshop supervisor)</span><span className="text-surface-500">Signed in ink on the handwritten sheet</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2">
            <span className="text-surface-700">Certificate</span>
            <span>{certificate
              ? <><span className="font-medium">{certificate.number}</span> <span className="text-surface-600">issued by {certificate.by}{forQualityLabel(certificate.as) ? `, ${forQualityLabel(certificate.as)}` : ''}</span> <span className="text-surface-500">{formatDateTime(certificate.issuedAt)}</span>{' · '}{signedCertificate ? <>signed copy {fileLink(signedCertificate)}</> : <span className="text-warning-700">to be signed by hand, then its scan uploaded</span>}</>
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
          title="Issue the pressure test certificate?"
          description="It is numbered and dated today, and the test closes. Then print it: the Workshop Manager signs it as approved for release and the Quality Engineer as certified, and its signed scan is uploaded for the data pack."
          confirmLabel="Issue certificate"
        />
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" loading={busy} onClick={() => onSave(data())}>Save results</Button>
          <Button size="sm" variant="primary" loading={busy} disabled={waitingSheets.length === 0} onClick={() => setConfirming(true)}>Submit</Button>
          {waitingSheets.length === 0 && <span className="text-xs text-surface-500">Upload the handwritten sheet of attempt {next} first: its figures are entered from it.</span>}
          {missing.length > 0 && <span className="text-xs text-surface-500">Still to fill in: {missing.slice(0, 2).join('; ')}{missing.length > 2 ? `; and ${missing.length - 2} more` : ''}.</span>}
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          open onClose={() => setConfirming(false)} loading={busy}
          onConfirm={() => { setConfirming(false); onSubmit(data()); }}
          title="Submit the test?"
          description={`${judged.map(({ s, missing: m, failures }) => `${s.serialNo}: ${m.length ? 'not complete' : failures.length ? (s.ncrRef ? `fail (${s.ncrRef})` : 'fail, an NCR is raised') : 'pass'}`).join('. ')}. You sign attempt ${next} as verified by Quality, with today's date. ${judged.some((j) => j.failures.length > 0) ? 'What fails is tested again, from a new handwritten sheet.' : 'Then the certificate is issued.'}`}
          confirmLabel="Submit"
        />
      )}
    </section>
  );
}
