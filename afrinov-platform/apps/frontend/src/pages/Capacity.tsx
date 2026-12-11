// Capacity (ADR-060): a month's load on each person and each trade against
// what they can give, and "can we take this job?": a quotation not yet won,
// spread over the dates proposed. Worked out on the server (control.service.ts).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { usePermissions } from '../hooks/usePermissions';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Field, Input, Select } from '../components/Field';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { NoAccess } from '../components/NoAccess';
import { Icon } from '../components/Icon';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { FRONTEND_ONLY } from '../api/client';
import { PROCUREMENT_ENABLED } from '../config/features';
import { today } from '../lib/dates';
import { hoursText, monthLabel, shiftMonth } from '../lib/projectControl';

interface CapacityMonth {
  month: string; workingDays: number; hoursPerDay: number; capacityPerPerson: string;
  people: Array<{ recipientId: string; name: string; trade: { id: string; role: string } | null; capacity: string; load: string; free: string; utilisation: number | null; byProject: Array<{ projectNumber: string | null; recorded: string; planned: string; hours: string }> }>;
  trades: Array<{ labourRateId: string; role: string; people: number; capacity: string; load: string; proposed: string; free: string; fits: boolean }>;
  proposal: { salesRfq: { number: string; status: string; projectNumber: string; equipment: string | null }; start: string; end: string; workingDays: number } | null;
  fits: boolean | null;
}
interface SalesRfqRow { id: string; number: string; status: string; projectNumber: string; equipment: string | null; budget?: { supersededAt: string | null } | null }

const PALETTE = ['bg-brand-500', 'bg-info-500', 'bg-success-500', 'bg-warning-500', 'bg-danger-400', 'bg-surface-500'];

export function Capacity() {
  const { hasPermission } = usePermissions();
  const [month, setMonth] = useState(today().slice(0, 7));
  const [salesRfqId, setSalesRfqId] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [asked, setAsked] = useState<{ salesRfqId: string; start: string; end: string } | null>(null);
  const canSeeQuotes = PROCUREMENT_ENABLED && hasPermission('sales:view');
  const quotes = useApi<SalesRfqRow[]>(canSeeQuotes && !FRONTEND_ONLY ? '/sales-rfqs' : null);
  const query = `/capacity?month=${month}${asked ? `&salesRfqId=${asked.salesRfqId}&start=${asked.start}&end=${asked.end}` : ''}`;
  // The server also lets anyone who manages an open project in.
  const cap = useApi<CapacityMonth>(FRONTEND_ONLY ? null : query);
  if (FRONTEND_ONLY) {
    return <div><PageHeader title="Capacity" /><EmptyState title="Not in the demo build" description="Capacity needs the platform's server." /></div>;
  }
  if (cap.error?.code === 'FORBIDDEN') return <NoAccess title="Capacity" action="see capacity" section={{ label: 'Dashboard', to: '/' }} />;

  const projects = [...new Set((cap.data?.people ?? []).flatMap((p) => p.byProject.map((b) => b.projectNumber ?? '')))].sort();
  const colour = (projectNumber: string | null) => (projectNumber ? PALETTE[projects.indexOf(projectNumber) % (PALETTE.length - 1)] : PALETTE[PALETTE.length - 1]);
  // A quotation that is its project's current budget already loads the month through its crews: checking it would count it twice.
  const open = (quotes.data ?? []).filter((q) => q.status !== 'CANCELLED' && !(q.budget && q.budget.supersededAt === null));

  return (
    <div>
      <PageHeader
        title="Capacity"
        description="Each person's load in a month against what they can give: the month's working days (Monday to Friday, less closed days) × the hours in a working day. Load is time recorded, or on job cards sent and waiting, plus the hours left on each step, spread over the step's remaining working days."
      />
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Month before"><Icon.ChevronLeft size={14} /></Button>
        <span className="font-medium">{monthLabel(month)}</span>
        <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Month after"><Icon.ChevronRight size={14} /></Button>
        {cap.data && <span className="text-sm text-surface-600">{cap.data.workingDays} working days × {cap.data.hoursPerDay} h = {hoursText(cap.data.capacityPerPerson)} per person</span>}
      </div>

      {cap.error && cap.error.code !== 'FORBIDDEN' && !cap.stale && <ErrorState error={cap.error} onRetry={cap.reload} />}
      {cap.stale && <StaleDataNotice error={cap.error} onRetry={cap.reload} />}
      {cap.loading && !cap.data && <Skeleton h={200} />}

      {cap.data && (
        <div className="space-y-6">
          <section className="surface-card p-4" aria-label="Can we take this job?">
            <h2 className="text-h3 text-surface-900 mb-2">Can we take this job?</h2>
            {canSeeQuotes && quotes.error && !quotes.stale && <ErrorState error={quotes.error} onRetry={quotes.reload} />}
            {canSeeQuotes && quotes.stale && <StaleDataNotice error={quotes.error} onRetry={quotes.reload} label="Could not refresh the quotations" />}
            {canSeeQuotes ? (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Quotation" htmlFor="cap-rfq" className="min-w-[16rem]">
                  <Select id="cap-rfq" value={salesRfqId} onChange={(e) => setSalesRfqId(e.target.value)}>
                    <option value="">Choose a Sales RFQ…</option>
                    {open.map((q) => <option key={q.id} value={q.id}>{q.number} · {q.projectNumber}{q.equipment ? ` · ${q.equipment}` : ''} ({q.status.toLowerCase().replace('_', ' ')})</option>)}
                  </Select>
                </Field>
                <Field label="Starting" htmlFor="cap-start"><Input id="cap-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
                <Field label="Finishing" htmlFor="cap-end"><Input id="cap-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
                <Button variant="primary" disabled={!salesRfqId || !start || !end || end < start} onClick={() => setAsked({ salesRfqId, start, end })}>Check</Button>
                {asked && <Button variant="ghost" onClick={() => setAsked(null)}>Clear</Button>}
              </div>
            ) : <p className="text-sm text-surface-500">Sales, the Director and the CEO choose a quotation here.</p>}
            {cap.data.proposal && (
              <p className={`text-sm mt-2 ${cap.data.fits ? 'text-success-700' : 'text-danger-700'}`}>
                {cap.data.proposal.salesRfq.number}, {cap.data.proposal.workingDays} working days from {cap.data.proposal.start}:{' '}
                {cap.data.fits ? 'every trade it needs has room this month.' : `short this month in ${cap.data.trades.filter((t) => !t.fits && Number(t.proposed) > 0).map((t) => `${t.role} (${hoursText(String(-Number(t.free)))} short)`).join(', ')}.`}
              </p>
            )}
          </section>

          <section aria-label="By trade">
            <h2 className="text-h3 text-surface-900 mb-2">By trade</h2>
            <div className="surface-card overflow-x-auto">
              <table className="w-full text-sm" aria-label="Capacity by trade">
                <thead>
                  <tr className="text-left text-surface-500 border-b border-surface-200">
                    <th className="py-2 px-3">Trade</th><th className="py-2 px-2 text-right">People</th><th className="py-2 px-2 text-right">Capacity</th>
                    <th className="py-2 px-2 text-right">Load</th>{cap.data.proposal && <th className="py-2 px-2 text-right">This job</th>}<th className="py-2 px-3 text-right">Free</th>
                  </tr>
                </thead>
                <tbody>
                  {cap.data.trades.map((t) => (
                    <tr key={t.labourRateId} className="border-b border-surface-100">
                      <td className="py-2 px-3">{t.role}</td>
                      <td className="py-2 px-2 text-right text-num">{t.people}</td>
                      <td className="py-2 px-2 text-right text-num">{hoursText(t.capacity)}</td>
                      <td className="py-2 px-2 text-right text-num">{hoursText(t.load)}</td>
                      {cap.data!.proposal && <td className="py-2 px-2 text-right text-num">{hoursText(t.proposed)}</td>}
                      <td className={`py-2 px-3 text-right text-num ${Number(t.free) < 0 ? 'text-danger-700 font-medium' : ''}`}>{hoursText(t.free)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="By person">
            <h2 className="text-h3 text-surface-900 mb-2">By person</h2>
            {cap.data.people.length === 0 ? <EmptyState title="Nobody yet" description="Give each worker their trade on Recipients." /> : (
              <div className="surface-card divide-y divide-surface-100">
                {cap.data.people.map((p) => {
                  const capH = Number(p.capacity) || 1;
                  return (
                    <div key={p.recipientId} className="p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span><span className="font-medium">{p.name}</span> <span className="text-surface-500">{p.trade?.role}</span></span>
                        <span className="text-num">
                          {hoursText(p.load)} of {hoursText(p.capacity)}
                          {p.utilisation !== null && <Badge tone={p.utilisation > 100 ? 'danger' : p.utilisation >= 90 ? 'warning' : 'neutral'} className="ml-2">{p.utilisation}%</Badge>}
                        </span>
                      </div>
                      <div className="h-3 rounded bg-surface-100 overflow-hidden flex mt-1" role="img" aria-label={`${p.name}: ${p.byProject.map((b) => `${b.projectNumber ?? 'workshop'} ${Number(b.hours)} h`).join(', ') || 'nothing'}`}>
                        {p.byProject.map((b) => (
                          <div key={b.projectNumber ?? 'none'} className={colour(b.projectNumber)} style={{ width: `${Math.min(100, (Number(b.hours) / capH) * 100)}%` }} title={`${b.projectNumber ?? 'Workshop activities'}: ${Number(b.hours)} h`} />
                        ))}
                      </div>
                      {p.byProject.length > 0 && (
                        <div className="text-xs text-surface-500 mt-1">
                          {p.byProject.map((b) => (
                            <span key={b.projectNumber ?? 'none'} className="mr-3">
                              {b.projectNumber ? <Link className="link" to={`/projects/${encodeURIComponent(b.projectNumber)}`}>{b.projectNumber}</Link> : 'Workshop'} {Number(b.hours)} h
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
