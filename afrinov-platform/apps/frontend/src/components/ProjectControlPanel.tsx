// What a project adds up to (ADR-060): hours against the allowance, spend
// against the budget, material in and out, quality, and the signals worth a
// look. Every figure comes from GET /projects/:n/control, already cut to what
// the viewer may see: a section the server left out isn't shown.
import { Link } from 'react-router-dom';
import { Badge } from './Badge';
import { Alert } from './Alert';
import { formatMoney } from '../lib/poMoney';
import { crewText, formatDay } from '../lib/projectSchedule';
import { hoursText, nothingFlagged, varianceText, varianceTone, type ControlFigures } from '../lib/projectControl';

const qty = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-ZA', { maximumFractionDigits: 4 }) : v;
};

function Figure({ label, value, helper, tone }: { label: string; value: React.ReactNode; helper?: React.ReactNode; tone?: 'danger' | 'warning' | 'success' }) {
  const colour = tone === 'danger' ? 'text-danger-700' : tone === 'warning' ? 'text-warning-700' : tone === 'success' ? 'text-success-700' : 'text-surface-900';
  return (
    <div className="surface-card p-3">
      <div className="text-xs text-surface-500">{label}</div>
      <div className={`text-h3 text-num mt-1 ${colour}`}>{value}</div>
      {helper && <div className="text-xs text-surface-500 mt-1">{helper}</div>}
    </div>
  );
}

/** The figures, laid out for the project page or the printed report. */
export function ProjectControlPanel({ figures: f, printing = false }: { figures: ControlFigures; printing?: boolean }) {
  const behind = f.schedule.daysLate !== null && f.schedule.daysLate > 0;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Figure label="Done" value={f.schedule.progress === null ? '—' : `${f.schedule.progress}%`} helper={f.schedule.forecastEnd ? `finish ${formatDay(f.schedule.forecastEnd)}` : undefined} />
        <Figure label="Against plan" value={f.schedule.daysLate === null ? '—' : behind ? `${f.schedule.daysLate} day${f.schedule.daysLate === 1 ? '' : 's'} behind` : 'On plan'}
          tone={behind ? 'warning' : 'success'} helper="working days" />
        <Figure label="Hours booked" value={`${hoursText(f.hours.booked)}`} helper={f.budget ? `of ${hoursText(f.hours.allowed)} allowed` : 'no budget yet'} />
        <Figure label="Hours forecast" value={hoursText(f.hours.forecast)}
          tone={f.budget && Number(f.hours.forecast) > Number(f.hours.allowed) ? 'warning' : undefined}
          helper={Number(f.hours.pending) > 0 ? `${hoursText(f.hours.pending)} not approved yet` : undefined} />
        {f.spend ? (
          <Figure label="Forecast cost" value={formatMoney(f.spend.forecastCost)}
            tone={varianceTone(f.spend.variance) === 'danger' ? 'danger' : f.spend.variance ? 'success' : undefined}
            helper={varianceText(f.spend.variance)} />
        ) : (
          <Figure label="Steps" value={f.steps.filter((s) => s.done).length + ' / ' + f.steps.length} helper="done" />
        )}
      </div>

      <section aria-label="What needs attention">
        <h3 className="text-sm font-semibold text-surface-800 mb-2">What needs attention</h3>
        {f.signals.length === 0 ? <p className="text-sm text-surface-500">{nothingFlagged(f)}</p> : (
          <ul className="space-y-1">
            {f.signals.map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-sm">
                <Badge tone={s.severity === 'danger' ? 'danger' : s.severity === 'warning' ? 'warning' : 'info'} dot>{s.severity === 'info' ? 'Note' : s.severity === 'danger' ? 'Act' : 'Watch'}</Badge>
                <span>{s.text}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Budget">
        <h3 className="text-sm font-semibold text-surface-800 mb-2">Budget</h3>
        {f.budget ? (
          <p className="text-sm text-surface-700">
            From Sales RFQ <span className="font-medium">{f.budget.salesRfq.number}</span>
            {f.budget.salesRfq.quoteReference && <> (quotation {f.budget.salesRfq.quoteReference})</>}, accepted {formatDay(f.budget.acceptedAt.slice(0, 10))} by {f.budget.acceptedBy.name}
            {f.budget.clientOrderRef && <>; client order {f.budget.clientOrderRef}</>}.
          </p>
        ) : (
          <p className="text-sm text-surface-500">No budget yet. Sales accepts the quotation the client ordered as the budget, on its Sales RFQ.</p>
        )}
      </section>

      <section aria-label="Hours by trade">
        <h3 className="text-sm font-semibold text-surface-800 mb-2">Hours by trade</h3>
        {f.hours.byTrade.length === 0 ? <p className="text-sm text-surface-500">No hours allowed, planned or recorded yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-label="Hours by trade">
              <thead>
                <tr className="text-left text-surface-500 border-b border-surface-200">
                  <th className="py-2 pr-2">Trade</th>
                  <th className="py-2 px-2 text-right">Allowed</th>
                  <th className="py-2 px-2 text-right">Planned</th>
                  <th className="py-2 px-2 text-right">Booked</th>
                  <th className="py-2 px-2 text-right">Not approved</th>
                  <th className="py-2 px-2 text-right">Forecast</th>
                  <th className="py-2 pl-2 text-right">Left of allowance</th>
                </tr>
              </thead>
              <tbody>
                {f.hours.byTrade.map((t) => (
                  <tr key={t.labourRateId} className="border-b border-surface-100">
                    <td className="py-2 pr-2">
                      {t.role}
                      {t.overAllowance && <Badge tone="warning" className="ml-2">Over allowance</Badge>}
                      {!t.overAllowance && t.allowanceUsed && <Badge tone="warning" className="ml-2">Allowance used</Badge>}
                    </td>
                    <td className="py-2 px-2 text-right text-num">{hoursText(t.allowed)}</td>
                    <td className="py-2 px-2 text-right text-num">{hoursText(t.planned)}</td>
                    <td className="py-2 px-2 text-right text-num">{hoursText(t.booked)}</td>
                    <td className="py-2 px-2 text-right text-num text-surface-500">{hoursText(t.pending)}</td>
                    <td className={`py-2 px-2 text-right text-num ${t.overAllowance ? 'text-warning-700 font-medium' : ''}`}>{hoursText(t.forecast)}</td>
                    <td className="py-2 pl-2 text-right text-num">{hoursText(t.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-surface-500 mt-2">
              Allowed is from the budget (hours × each line&apos;s quantity). Booked is approved time only. Not approved is time recorded, or on a job card sent, and still waiting.
              Forecast is booked plus not approved, plus the hours left on steps not done: what each person last said is still needed, or what is left of their plan.
            </p>
          </div>
        )}
      </section>

      <section aria-label="Hours by step">
        <h3 className="text-sm font-semibold text-surface-800 mb-2">Hours by step and person</h3>
        {f.steps.every((s) => s.crewCount === 0) ? <p className="text-sm text-surface-500">No crew planned and no time recorded on any step yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-label="Hours by step and person">
              <thead>
                <tr className="text-left text-surface-500 border-b border-surface-200">
                  <th className="py-2 pr-2">Step / person</th>
                  <th className="py-2 px-2 text-right">Planned</th>
                  <th className="py-2 px-2 text-right">Booked</th>
                  <th className="py-2 px-2 text-right">Not approved</th>
                  <th className="py-2 pl-2 text-right">Forecast</th>
                </tr>
              </thead>
              <tbody>
                {f.steps.filter((s) => s.crewCount > 0).map((s) => (
                  <FragmentRows key={s.stepId} step={s} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {f.spend && (
        <section aria-label="Spend">
          <h3 className="text-sm font-semibold text-surface-800 mb-2">Budget against spend <span className="font-normal text-surface-500">(rand, excl. VAT, at cost)</span></h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-label="Budget against spend">
              <thead>
                <tr className="text-left text-surface-500 border-b border-surface-200">
                  <th className="py-2 pr-2"></th>
                  <th className="py-2 px-2 text-right">Budget</th>
                  <th className="py-2 px-2 text-right">Spent so far</th>
                  <th className="py-2 pl-2 text-right">Forecast</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-surface-100">
                  <td className="py-2 pr-2">Labour <span className="text-xs text-surface-500">booked hours at the trade rate, overtime at its multiplier</span></td>
                  <td className="py-2 px-2 text-right text-num">{formatMoney(f.spend.budget?.labourCost ?? null)}</td>
                  <td className="py-2 px-2 text-right text-num">{formatMoney(f.spend.labour.booked)}</td>
                  <td className="py-2 pl-2 text-right text-num">{formatMoney(f.spend.labour.forecast)}</td>
                </tr>
                <tr className="border-b border-surface-100">
                  <td className="py-2 pr-2">Material <span className="text-xs text-surface-500">received {formatMoney(f.spend.material.received)}, still owed on placed orders {formatMoney(f.spend.material.committed)}</span></td>
                  <td className="py-2 px-2 text-right text-num">{formatMoney(f.spend.budget?.materialCost ?? null)}</td>
                  <td className="py-2 px-2 text-right text-num">{formatMoney(f.spend.material.received)}</td>
                  <td className="py-2 pl-2 text-right text-num">{formatMoney(f.spend.material.spent)}</td>
                </tr>
                <tr className="border-b border-surface-100">
                  <td className="py-2 pr-2">Other costs and delivery <Badge tone="neutral" className="ml-1">Not tracked</Badge></td>
                  <td className="py-2 px-2 text-right text-num">{f.spend.budget ? formatMoney(String(Number(f.spend.budget.otherCost) + Number(f.spend.budget.deliveryCost))) : '—'}</td>
                  <td className="py-2 px-2 text-right text-num text-surface-400">—</td>
                  <td className="py-2 pl-2 text-right text-num">{formatMoney(f.spend.other.atBudget)}</td>
                </tr>
                <tr className="font-medium">
                  <td className="py-2 pr-2">Total</td>
                  <td className="py-2 px-2 text-right text-num">{formatMoney(f.spend.budget?.cost ?? null)}</td>
                  <td className="py-2 px-2 text-right text-num"></td>
                  <td className={`py-2 pl-2 text-right text-num ${varianceTone(f.spend.variance) === 'danger' ? 'text-danger-700' : ''}`}>{formatMoney(f.spend.forecastCost)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {f.spend.material.notPlaced.length > 0 && (
            <p className="text-xs text-surface-500 mt-2">
              Not counted, as not placed yet: {f.spend.material.notPlaced.map((o) => `${o.number} (${o.status === 'DRAFT' ? 'draft' : 'waiting to be signed'}${o.value ? `, ${formatMoney(o.value)}` : ''})`).join('; ')}.
            </p>
          )}
          {(f.spend.material.unpricedLines > 0 || f.spend.material.unconvertedLines > 0) && (
            <p className="text-xs text-warning-700 mt-1">
              {f.spend.material.unpricedLines > 0 && `${f.spend.material.unpricedLines} order line(s) have no price. `}
              {f.spend.material.unconvertedLines > 0 && `${f.spend.material.unconvertedLines} line(s) in another currency have no exchange rate yet.`}
            </p>
          )}
          {f.margin && (
            <p className="text-sm text-surface-700 mt-3">
              Quoted {formatMoney(f.margin.revenueExVat)} excl. VAT. Margin at quoted rates: {formatMoney(f.margin.quoted)}{f.margin.quotedPercent && ` (${f.margin.quotedPercent}%)`} quoted,
              {' '}<span className={Number(f.margin.forecast) < Number(f.margin.quoted) ? 'text-warning-700' : ''}>{formatMoney(f.margin.forecast)}{f.margin.forecastPercent && ` (${f.margin.forecastPercent}%)`} forecast</span>.
            </p>
          )}
        </section>
      )}

      <section aria-label="Material">
        <h3 className="text-sm font-semibold text-surface-800 mb-2">Material for this project <span className="font-normal text-surface-500">(quantities)</span></h3>
        {f.materials.items.length === 0 ? <p className="text-sm text-surface-500">Nothing received for, issued to or returned from this project yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-label="Material for this project">
              <thead>
                <tr className="text-left text-surface-500 border-b border-surface-200">
                  <th className="py-2 pr-2">Item</th>
                  <th className="py-2 px-2 text-right">Received</th>
                  <th className="py-2 px-2 text-right">Issued</th>
                  <th className="py-2 px-2 text-right">Returned</th>
                  <th className="py-2 px-2 text-right">Used</th>
                  <th className="py-2 pl-2 text-right">Held now</th>
                </tr>
              </thead>
              <tbody>
                {f.materials.items.map((m) => (
                  <tr key={m.materialId} className="border-b border-surface-100">
                    <td className="py-2 pr-2">{m.name} <span className="text-xs text-surface-500">{m.sku} · {m.unit}</span></td>
                    <td className="py-2 px-2 text-right text-num">{qty(m.received)}</td>
                    <td className="py-2 px-2 text-right text-num">{qty(m.issued)}</td>
                    <td className="py-2 px-2 text-right text-num">{qty(m.returned)}</td>
                    <td className="py-2 px-2 text-right text-num">{qty(m.used)}</td>
                    <td className="py-2 pl-2 text-right text-num">{qty(m.heldNow)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {f.materials.byRecipient.length > 0 && (
              <p className="text-xs text-surface-500 mt-2">
                Issued to: {f.materials.byRecipient.map((r) => `${r.name} (${qty(r.used)} used of ${qty(r.issued)} issued)`).join('; ')}.
                Issues and returns are the same material already received, so they are never added to its cost.
              </p>
            )}
            {!printing && <p className="text-xs mt-1"><Link className="link" to={`/reports/consumption?projectNumber=${encodeURIComponent(f.project.projectNumber)}`}>Every movement, in Stock used</Link></p>}
          </div>
        )}
      </section>

      {f.quality && (
        <section aria-label="Quality">
          <h3 className="text-sm font-semibold text-surface-800 mb-2">Quality</h3>
          <ul className="text-sm space-y-1">
            <li>Plan in force: {f.quality.planInForce ? `Rev ${f.quality.planInForce.revision}, ${f.quality.planInForce.cleared} of ${f.quality.planInForce.required} clearances signed off` : 'none approved yet'}.</li>
            <li>Open NCRs: {f.quality.openNcrs}.</li>
            <li>Data pack: {f.quality.latestDataPack ? `version ${f.quality.latestDataPack.version}, ${f.quality.latestDataPack.status.toLowerCase().replace('_', ' ')}` : 'not generated yet'}.</li>
            {f.quality.completionBlocker && <li className="text-warning-700">Before it can be completed: {f.quality.completionBlocker}</li>}
          </ul>
        </section>
      )}

      <Alert tone="info" title="What these figures can't show">
        <ul className="list-disc pl-5 space-y-0.5">{f.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
      </Alert>
    </div>
  );
}

function FragmentRows({ step: s }: { step: ControlFigures['steps'][number] }) {
  return (
    <>
      <tr className="border-b border-surface-100 bg-surface-50">
        <td className="py-2 pr-2 font-medium">{s.name} <span className="text-xs text-surface-500">{s.scheduleName}{s.done ? ' · done' : ''}</span></td>
        <td className="py-2 px-2 text-right text-num">{hoursText(s.planned)}</td>
        <td className="py-2 px-2 text-right text-num">{hoursText(s.booked)}</td>
        <td className="py-2 px-2 text-right text-num text-surface-500">{hoursText(s.pending)}</td>
        <td className="py-2 pl-2 text-right text-num">{hoursText(s.forecast)}</td>
      </tr>
      {s.crew.map((c) => (
        <tr key={c.recipientId} className="border-b border-surface-100">
          <td className="py-1.5 pr-2 pl-4">
            {c.name}{c.trade && <span className="text-xs text-surface-500"> · {c.trade}</span>}
            {!c.onCrew && <Badge tone="neutral" className="ml-2" title="Recorded time on this step without being on its crew">Not on crew</Badge>}
          </td>
          <td className="py-1.5 px-2 text-right text-num">{hoursText(c.planned)}</td>
          <td className="py-1.5 px-2 text-right text-num">{hoursText(c.booked)}</td>
          <td className="py-1.5 px-2 text-right text-num text-surface-500">{hoursText(c.pending)}</td>
          <td className="py-1.5 pl-2 text-right text-num">{hoursText(c.forecast)}</td>
        </tr>
      ))}
      {s.crew.length < s.crewCount && (
        <tr className="border-b border-surface-100"><td colSpan={5} className="py-1.5 pl-4 text-surface-500">{s.crew.length > 0 ? `and ${crewText([], s.crewCount - s.crew.length)} more` : crewText([], s.crewCount)}</td></tr>
      )}
    </>
  );
}
