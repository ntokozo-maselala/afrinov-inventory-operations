// A pressure test entered on screen (ADR-064, ADR-066): one sheet per item of
// the request, and for each the Quality Engineer picks the test it takes, on
// Afrinov's sheet for it: a single or double acting cylinder test (the
// Hydraulic Cylinder Test Report Sheet: the cylinder's details, the stroke test,
// the static pressure test and the final checks) or a mechanical seal test (the
// Mechanical Seal Test Report Sheet: the seal's details, the water pressure test
// and its final checks). The Quality Engineer enters it and types the
// technician's name; each sheet shows Pass or Fail as the figures are entered,
// as the server will decide it. Submitting signs it as verified by Quality and
// raises an NCR for a failed item. Each submission is an attempt (ADR-071): a
// failed item is tested again, alone, the items that passed keeping their
// result, until every item has passed. Only then is the Workshop supervisor's
// release signed on the printed sheets, every attempt on them, and its upload
// closes the test.
import { useState } from 'react';
import { Alert } from '../components/Alert';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Field, Input, Select } from '../components/Field';
import { formatDate, formatDateTime } from '../lib/format';
import { TEST_TYPES, TEST_TYPE_LABEL, checksOf, judge, sheetOf, type CylinderSignatures, type StrokeCycle, type TestAttempt, type TestSheet, type TestType, type WaterTest } from '../lib/cylinderTest';

const cell = 'border border-surface-200 p-1';
type YesNo = boolean | null | undefined;
const ynValue = (v: YesNo) => (v === true ? 'yes' : v === false ? 'no' : '');
const ynOf = (v: string): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null);

/** A Yes/No choice, blank until chosen. */
function YesNoSelect({ id, label, value, onChange, disabled, yes = 'Yes', no = 'No' }: { id?: string; label: string; value: YesNo; onChange: (v: boolean | null) => void; disabled?: boolean; yes?: string; no?: string }) {
  return (
    <Select id={id} aria-label={label} value={ynValue(value)} disabled={disabled} onChange={(e) => onChange(ynOf(e.target.value))}>
      <option value="">—</option><option value="yes">{yes}</option><option value="no">{no}</option>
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
  return (
    <>
      <section aria-label={`Stroke test of ${n}`}>
        <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">2. Stroke test – {double ? 'double' : 'single'} acting cylinder</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead className="bg-surface-50 text-surface-600"><tr>
              <th className={`${cell} w-12`}>Cycle</th><th className={cell}>Extend pressure (bar)</th><th className={cell}>Stroke achieved (mm)</th><th className={`${cell} w-24`}>Leakage</th>
              {double && <th className={`${cell} w-24`}>Retracted</th>}<th className={cell}>Remarks</th>
            </tr></thead>
            <tbody>
              {sheet.cycles.map((c, i) => (
                <tr key={i}>
                  <td className={`${cell} text-center text-surface-600`}>{i + 1}</td>
                  <td className={cell}><Input aria-label={`${n} cycle ${i + 1} extend pressure`} inputMode="decimal" maxLength={20} value={c.extendPressure} disabled={d} onChange={(e) => setCycle(i, { extendPressure: e.target.value })} /></td>
                  <td className={cell}><Input aria-label={`${n} cycle ${i + 1} stroke achieved`} inputMode="decimal" maxLength={20} value={c.strokeAchieved} disabled={d} onChange={(e) => setCycle(i, { strokeAchieved: e.target.value })} /></td>
                  <td className={cell}><YesNoSelect label={`${n} cycle ${i + 1} leakage`} value={c.leakage} disabled={d} onChange={(v) => setCycle(i, { leakage: v })} /></td>
                  {double && <td className={cell}><YesNoSelect label={`${n} cycle ${i + 1} retracted`} value={c.retracted} disabled={d} onChange={(v) => setCycle(i, { retracted: v })} /></td>}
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
          <Field label="Pressure drop (bar)" htmlFor={`cyl-${n}-st-drop`} help="0 if none: any drop fails it."><Input id={`cyl-${n}-st-drop`} inputMode="decimal" maxLength={20} value={sheet.staticTest.pressureDrop} disabled={d} onChange={(e) => setStatic({ pressureDrop: e.target.value })} /></Field>
          <Field label="Leakage" htmlFor={`cyl-${n}-st-leak`}><YesNoSelect id={`cyl-${n}-st-leak`} label={`${n} static test leakage`} value={sheet.staticTest.leakage} disabled={d} onChange={(v) => setStatic({ leakage: v })} /></Field>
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

/** A seal's water pressure test: section 2 of the Mechanical Seal Test Report Sheet (ADR-066). */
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

/** The test as entered: the technician, the date, each item's sheet; Save and Submit while open. */
export function CylinderPanel({ fields, editable, busy, onSave, onSubmit }: {
  fields: Record<string, unknown>; editable: boolean; busy: boolean;
  onSave: (data: Record<string, unknown>) => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [sheets, setSheets] = useState<TestSheet[]>(() => ((fields.sheets as Array<Parameters<typeof sheetOf>[0]> | undefined) ?? []).map(sheetOf));
  const [technician, setTechnician] = useState((fields.technician as string | null) ?? '');
  const [testDate, setTestDate] = useState((fields.testDate as string | null) ?? '');
  const [confirming, setConfirming] = useState(false);
  const sig = (fields.signatures ?? {}) as CylinderSignatures;
  const attempts = (fields.attempts as TestAttempt[] | undefined) ?? [];
  const data = () => ({ sheets, technician: technician.trim() || null, testDate: testDate || null });
  // ADR-071: while open, an item that passed in an earlier attempt is kept as it passed; the rest are tested in this one.
  const testing = sheets.filter((s) => s.result !== 'PASS');
  const judged = testing.map((s) => ({ s, ...judge(s) }));
  const missing = judged.flatMap((j) => j.missing);
  const next = attempts.length + 1;
  return (
    <section aria-label="Pressure test" className="space-y-3">
      <h3 className="text-sm font-semibold text-surface-900">Pressure test{editable && attempts.length > 0 ? `, attempt ${next}` : ''}</h3>
      {editable && attempts.length > 0 && (
        <Alert tone="warning" title={`Retest of ${testing.map((s) => s.serialNo).join(', ')}`}>
          Attempt {attempts.length} failed. Enter the retest of what failed; {sheets.length > testing.length ? 'what passed keeps its result. ' : ''}{"A failure again goes on the item's NCR. The test is printed for the Workshop supervisor's release once every item has passed."}
        </Alert>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Tested by (technician)" htmlFor="cyl-tech" required={editable} className="sm:col-span-2">
          <Input id="cyl-tech" maxLength={200} value={technician} disabled={!editable} onChange={(e) => setTechnician(e.target.value)} placeholder="The technician's name, as on the sheet" />
        </Field>
        <Field label="Date of the test" htmlFor="cyl-date"><Input id="cyl-date" type="date" value={testDate} disabled={!editable} onChange={(e) => setTestDate(e.target.value)} /></Field>
      </div>
      {sheets.map((s, i) => <SheetPanel key={s.serialNo} sheet={s} editable={editable && s.result !== 'PASS'} showAttempt={attempts.length > 1 || (editable && attempts.length > 0)} onChange={(x) => setSheets((all) => all.map((y, j) => (j === i ? x : y)))} />)}
      {(attempts.length > 1 || (editable && attempts.length > 0)) && (
        <section aria-label="Attempts">
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">Attempts</h4>
          <ol className="text-sm divide-y divide-surface-100 surface-card">
            {attempts.map((a) => (
              <li key={a.number} className="px-3 py-2">
                <div className="flex flex-wrap gap-x-2"><span className="font-medium">Attempt {a.number}</span><span className="text-surface-500">{a.testDate ? formatDate(a.testDate) : ''} · tested by {a.technician} · verified by {a.verified.by}</span></div>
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
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Approved for release (Workshop supervisor)</span><span className="text-surface-500">Signed on the printed sheets; their upload closes the test</span></li>
        </ul>
      </section>
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" loading={busy} onClick={() => onSave(data())}>Save results</Button>
          <Button size="sm" variant="primary" loading={busy} onClick={() => setConfirming(true)}>Submit</Button>
          {missing.length > 0 && <span className="text-xs text-surface-500">Still to fill in: {missing.slice(0, 2).join('; ')}{missing.length > 2 ? `; and ${missing.length - 2} more` : ''}.</span>}
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          open onClose={() => setConfirming(false)} loading={busy}
          onConfirm={() => { setConfirming(false); onSubmit(data()); }}
          title="Submit the test?"
          description={`${judged.map(({ s, missing: m, failures }) => `${s.serialNo}: ${m.length ? 'not complete' : failures.length ? (s.ncrRef ? `fail (${s.ncrRef})` : 'fail, an NCR is raised') : 'pass'}`).join('. ')}. You sign attempt ${next} as verified by Quality, with today's date. ${judged.some((j) => j.failures.length > 0) ? 'What fails is tested again; nothing is released yet.' : "Then print it for the Workshop supervisor's release."}`}
          confirmLabel="Submit"
        />
      )}
    </section>
  );
}
