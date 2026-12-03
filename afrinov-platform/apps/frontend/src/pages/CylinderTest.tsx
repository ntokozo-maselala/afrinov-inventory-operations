// A hydraulic cylinder test entered on screen (ADR-064): one sheet per
// cylinder, as Afrinov's Hydraulic Cylinder Test Report Sheet: the cylinder's
// details, the stroke test, the static pressure test and the final checks. The
// Quality Engineer enters it and types the hydraulic technician's name; each
// sheet shows Pass or Fail as the figures are entered, as the server will
// decide it. Submitting signs it as verified by Quality and raises an NCR for a
// failed cylinder; the Workshop supervisor's release is signed on the printed
// sheet, and its upload closes the test.
import { useState } from 'react';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Field, Input, Select } from '../components/Field';
import { formatDateTime } from '../lib/format';
import { CYLINDER_TYPE_LABEL, FINAL_CHECKS, judge, type CylinderSheet, type CylinderSignatures, type CylinderType, type StrokeCycle } from '../lib/cylinderTest';

const cell = 'border border-surface-200 p-1';
type YesNo = boolean | null | undefined;
const ynValue = (v: YesNo) => (v === true ? 'yes' : v === false ? 'no' : '');
const ynOf = (v: string): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null);

/** A Yes/No choice, blank until chosen. */
function YesNoSelect({ label, value, onChange, disabled, yes = 'Yes', no = 'No' }: { label: string; value: YesNo; onChange: (v: boolean | null) => void; disabled?: boolean; yes?: string; no?: string }) {
  return (
    <Select aria-label={label} value={ynValue(value)} disabled={disabled} onChange={(e) => onChange(ynOf(e.target.value))}>
      <option value="">—</option><option value="yes">{yes}</option><option value="no">{no}</option>
    </Select>
  );
}

/** The cylinder's details: what each sheet's section 1 says. Shown when preparing the test, and in it while open. */
export function CylinderDetails({ sheet, onChange, disabled }: { sheet: CylinderSheet; onChange: (s: CylinderSheet) => void; disabled?: boolean }) {
  const set = (k: keyof CylinderSheet) => (e: { target: { value: string } }) => onChange({ ...sheet, [k]: e.target.value });
  const n = sheet.serialNo;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <Field label="Cylinder type" htmlFor={`cyl-${n}-type`}>
        <Select id={`cyl-${n}-type`} value={sheet.cylinderType} disabled={disabled} onChange={(e) => onChange({ ...sheet, cylinderType: e.target.value as CylinderType })}>
          <option value="SINGLE_ACTING">{CYLINDER_TYPE_LABEL.SINGLE_ACTING}</option>
          <option value="DOUBLE_ACTING">{CYLINDER_TYPE_LABEL.DOUBLE_ACTING}</option>
        </Select>
      </Field>
      <Field label="Bore diameter (mm)" htmlFor={`cyl-${n}-bore`}><Input id={`cyl-${n}-bore`} inputMode="decimal" maxLength={20} value={sheet.bore} disabled={disabled} onChange={set('bore')} /></Field>
      <Field label="Rod diameter (mm)" htmlFor={`cyl-${n}-rod`}><Input id={`cyl-${n}-rod`} inputMode="decimal" maxLength={20} value={sheet.rod} disabled={disabled} onChange={set('rod')} /></Field>
      <Field label="Stroke length (mm)" htmlFor={`cyl-${n}-stroke`}><Input id={`cyl-${n}-stroke`} inputMode="decimal" maxLength={20} value={sheet.stroke} disabled={disabled} onChange={set('stroke')} /></Field>
      <Field label="Operating pressure (bar)" htmlFor={`cyl-${n}-op`}><Input id={`cyl-${n}-op`} inputMode="decimal" maxLength={20} value={sheet.operatingPressure} disabled={disabled} onChange={set('operatingPressure')} /></Field>
      <Field label="Test pressure (bar)" htmlFor={`cyl-${n}-tp`}><Input id={`cyl-${n}-tp`} inputMode="decimal" maxLength={20} value={sheet.testPressure} disabled={disabled} onChange={set('testPressure')} /></Field>
      <Field label="Hydraulic fluid" htmlFor={`cyl-${n}-fluid`} className="col-span-2"><Input id={`cyl-${n}-fluid`} maxLength={100} value={sheet.hydraulicFluid} disabled={disabled} onChange={set('hydraulicFluid')} placeholder="e.g. ISO VG 46" /></Field>
    </div>
  );
}

/** One cylinder's tests: stroke cycles, static pressure test and final checks, with its result as it stands. */
function SheetPanel({ sheet, onChange, editable }: { sheet: CylinderSheet; onChange: (s: CylinderSheet) => void; editable: boolean }) {
  const n = sheet.serialNo;
  const double = sheet.cylinderType === 'DOUBLE_ACTING';
  const setCycle = (i: number, change: Partial<StrokeCycle>) => onChange({ ...sheet, cycles: sheet.cycles.map((c, j) => (j === i ? { ...c, ...change } : c)) });
  const setStatic = (change: Partial<CylinderSheet['staticTest']>) => onChange({ ...sheet, staticTest: { ...sheet.staticTest, ...change } });
  const setCheck = (key: string, change: { ok?: boolean | null; remarks?: string }) => onChange({ ...sheet, checks: { ...sheet.checks, [key]: { ok: null, remarks: '', ...sheet.checks[key as keyof typeof sheet.checks], ...change } } });
  const live = judge(sheet);
  const result = editable ? (live.missing.length > 0 ? null : live.failures.length > 0 ? 'FAIL' : 'PASS') : sheet.result ?? null;
  const failures = editable ? live.failures : sheet.failures ?? [];
  const d = !editable;
  return (
    <fieldset className="border border-surface-300 rounded" aria-label={`Cylinder ${n}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2 text-sm">
        <span className="font-semibold">{n}</span><span className="text-surface-400" aria-hidden="true">|</span><span>{sheet.description}</span>
        <span className="sm:ml-auto">
          {result === 'PASS' && <Badge tone="success" dot>Pass</Badge>}
          {result === 'FAIL' && <Badge tone="danger" dot>{sheet.ncrRef ? `Fail · ${sheet.ncrRef}` : editable ? 'Fail: an NCR is raised on submitting' : 'Fail'}</Badge>}
          {result === null && editable && <span className="text-xs text-surface-500">{live.missing.length} still to fill in</span>}
        </span>
      </div>
      <div className="space-y-3 p-2">
        <section aria-label={`Cylinder details of ${n}`}><h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">1. Cylinder details</h4><CylinderDetails sheet={sheet} onChange={onChange} disabled={d} /></section>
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
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">3. Static pressure test</h4>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <Field label="Test pressure (bar)" htmlFor={`cyl-${n}-st-tp`}><Input id={`cyl-${n}-st-tp`} inputMode="decimal" maxLength={20} value={sheet.staticTest.testPressure} disabled={d} onChange={(e) => setStatic({ testPressure: e.target.value })} /></Field>
            <Field label="Hold time" htmlFor={`cyl-${n}-st-hold`}><Input id={`cyl-${n}-st-hold`} maxLength={30} placeholder="e.g. 20 min" value={sheet.staticTest.holdTime} disabled={d} onChange={(e) => setStatic({ holdTime: e.target.value })} /></Field>
            <Field label="Pressure drop (bar)" htmlFor={`cyl-${n}-st-drop`} help="0 if none: any drop fails it."><Input id={`cyl-${n}-st-drop`} inputMode="decimal" maxLength={20} value={sheet.staticTest.pressureDrop} disabled={d} onChange={(e) => setStatic({ pressureDrop: e.target.value })} /></Field>
            <Field label="Leakage" htmlFor={`cyl-${n}-st-leak`}><YesNoSelect label={`${n} static test leakage`} value={sheet.staticTest.leakage} disabled={d} onChange={(v) => setStatic({ leakage: v })} /></Field>
            <Field label="Rod movement" htmlFor={`cyl-${n}-st-rod`}>
              <Select id={`cyl-${n}-st-rod`} value={sheet.staticTest.rodMovement ?? ''} disabled={d} onChange={(e) => setStatic({ rodMovement: (e.target.value || null) as 'SMOOTH' | 'NOT_SMOOTH' | null })}>
                <option value="">—</option><option value="SMOOTH">Smooth</option><option value="NOT_SMOOTH">Not smooth</option>
              </Select>
            </Field>
          </div>
        </section>
        <section aria-label={`Final test inspection of ${n}`}>
          <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">4. Final test inspection</h4>
          <table className="w-full text-sm border-collapse">
            <thead className="bg-surface-50 text-surface-600"><tr><th className={`${cell} text-left`}>Final check</th><th className={`${cell} w-28`}>Result</th><th className={cell}>Remarks</th></tr></thead>
            <tbody>
              {FINAL_CHECKS.map(([key, label]) => (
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

/** The test as entered: the technician, the date, each cylinder's sheet; Save and Submit while open. */
export function CylinderPanel({ fields, editable, busy, onSave, onSubmit }: {
  fields: Record<string, unknown>; editable: boolean; busy: boolean;
  onSave: (data: Record<string, unknown>) => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [sheets, setSheets] = useState<CylinderSheet[]>(() => ((fields.sheets as CylinderSheet[] | undefined) ?? []).map((s) => ({ ...s })));
  const [technician, setTechnician] = useState((fields.technician as string | null) ?? '');
  const [testDate, setTestDate] = useState((fields.testDate as string | null) ?? '');
  const [confirming, setConfirming] = useState(false);
  const sig = (fields.signatures ?? {}) as CylinderSignatures;
  const data = () => ({ sheets, technician: technician.trim() || null, testDate: testDate || null });
  const judged = sheets.map((s) => ({ s, ...judge(s) }));
  const missing = judged.flatMap((j) => j.missing);
  return (
    <section aria-label="Cylinder test" className="space-y-3">
      <h3 className="text-sm font-semibold text-surface-900">Hydraulic cylinder test</h3>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Tested by (hydraulic technician)" htmlFor="cyl-tech" required={editable} className="sm:col-span-2">
          <Input id="cyl-tech" maxLength={200} value={technician} disabled={!editable} onChange={(e) => setTechnician(e.target.value)} placeholder="The technician's name, as on the sheet" />
        </Field>
        <Field label="Date of the test" htmlFor="cyl-date"><Input id="cyl-date" type="date" value={testDate} disabled={!editable} onChange={(e) => setTestDate(e.target.value)} /></Field>
      </div>
      {sheets.map((s, i) => <SheetPanel key={s.serialNo} sheet={s} editable={editable} onChange={(x) => setSheets((all) => all.map((y, j) => (j === i ? x : y)))} />)}
      <section aria-label="Test approval">
        <h4 className="text-xs font-semibold uppercase text-surface-600 mb-1">5. Test approval</h4>
        <ul className="text-sm divide-y divide-surface-100 surface-card">
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Tested by (hydraulic technician)</span><span>{sig.technician ? <><span className="font-medium">{sig.technician.name}</span> <span className="text-surface-500">{sig.technician.on}</span></> : <span className="text-surface-500">On submitting</span>}</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Verified by (Quality)</span><span>{sig.verified ? <><span className="font-medium">{sig.verified.by}</span> <span className="text-success-700">Approved</span> <span className="text-surface-500">{formatDateTime(sig.verified.at)}</span></> : <span className="text-surface-500">On submitting</span>}</span></li>
          <li className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-surface-700">Approved for release (Workshop supervisor)</span><span className="text-surface-500">Signed on the printed sheet; its upload closes the test</span></li>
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
          description={`${judged.map(({ s, missing: m, failures }) => `${s.serialNo}: ${m.length ? 'not complete' : failures.length ? (s.ncrRef ? `fail (${s.ncrRef})` : 'fail, an NCR is raised') : 'pass'}`).join('. ')}. You sign it as verified by Quality, with today's date; then print it for the Workshop supervisor's release.`}
          confirmLabel="Submit"
        />
      )}
    </section>
  );
}
