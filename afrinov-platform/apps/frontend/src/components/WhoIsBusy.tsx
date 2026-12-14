// Who is busy, as drawn (ADR-074, C-5 and C-6): a day as a bar for each person,
// longer as each person's totals beside their hours by day, week or month. The
// server splits a range and works out every figure; this only lays them out.
import { addDays, startOfWeek } from '../lib/dates';
import { rangeOf } from '../lib/range';
import { hours, showsDay, type Workload } from '../lib/jobCards';
import { Badge } from './Badge';
import { HiddenDays } from './HiddenDays';
import { PersonName } from './PersonName';
import { Unallocated } from './Unallocated';

type Busy = Workload['people'][number];
type Period = Busy['periods'][number];
const isSent = (p: Period) => p.status !== null && p.status !== 'OPEN' && p.status !== 'RETURNED';

/** One person's day, as a bar with its hours beside it. */
export function BusyDay({ person: { recipient, unallocatedDays, unallocatedFlag, periods }, onOpen }: { person: Busy; onOpen: () => void }) {
  const p = periods[0]!;
  const sent = isSent(p);
  const full = Math.max((sent ? p.workedMinutes : p.plannedMinutes) + p.unallocatedMinutes, 480);
  return (
    <li className="grid grid-cols-1 sm:grid-cols-[11rem_1fr_18rem] gap-x-4 gap-y-1 items-center text-sm">
      <div><PersonName recipient={recipient} onOpen={onOpen} /></div>
      <div className="flex h-5 rounded bg-surface-100 overflow-hidden" aria-hidden="true">
        {sent
          ? <div className="bg-success-500" style={{ width: `${(p.workedMinutes / full) * 100}%` }} />
          : <div className="bg-surface-400" style={{ width: `${(p.plannedMinutes / full) * 100}%` }} />}
        <div className="bg-danger-500" style={{ width: `${(p.unallocatedMinutes / full) * 100}%` }} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span>{sent ? `${hours(p.workedMinutes)} worked` : `${hours(p.plannedMinutes)} planned, ${p.projected ? 'to come' : 'timesheet not sent'}`}, {hours(p.unallocatedMinutes)} unallocated{!!p.overtimeMinutes && `, ${hours(p.overtimeMinutes)} overtime`}</span>
        {p.provisional && <Badge tone="neutral">Provisional</Badge>}
        {p.overbookedMinutes > 0 && <Badge tone="danger">Overbooked {hours(p.overbookedMinutes)}</Badge>}
        {p.status === 'CLOSED' && <Badge tone="danger">Closed at zero</Badge>}
        {unallocatedFlag && <Badge tone="danger">{unallocatedDays} days unallocated</Badge>}
        {p.noClockOut && <Badge tone="warning">No clock-out</Badge>}
      </div>
    </li>
  );
}

const text = (day: string, as: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { ...as, timeZone: 'UTC' }).replace(',', '');
/** "Mon 14 Dec". */
const weekday = (day: string) => text(day, { weekday: 'short', day: 'numeric', month: 'short' });

/** The day, week or month each column stands for, as the server splits the range: its first day and its heading. */
function columnsOf(d: Workload): Array<[string, string]> {
  const cols: Array<[string, string]> = [];
  for (let at = d.from; at <= d.to;) {
    if (d.by === 'day') {
      if (showsDay(d, at)) cols.push([at, weekday(at)]);
      at = addDays(at, 1);
    } else if (d.by === 'week') {
      cols.push([at, `From ${weekday(at)}`]);
      at = addDays(startOfWeek(at), 7);
    } else {
      cols.push([at, text(at, { month: 'short', year: 'numeric' })]);
      at = addDays(rangeOf('month', at).to, 1);
    }
  }
  return cols;
}

/** One person's hours in a column: a day's, worked or still to come, or some days' added up. */
function BusyCell({ period: p, by }: { period: Period | undefined; by: Workload['by'] }) {
  if (!p) return <td className="py-2 px-1.5 text-right text-surface-500">—</td>;
  const sent = isSent(p);
  return (
    <td className={`py-2 px-1.5 text-right ${p.projected ? 'bg-surface-50' : ''}`}>
      {by === 'day'
        ? <div className="text-num">{hours(sent ? p.workedMinutes : p.plannedMinutes)} <span className="text-xs text-surface-500">{sent ? 'worked' : p.projected ? 'to come' : 'planned'}</span></div>
        : <div className="text-num whitespace-nowrap">{hours(p.workedMinutes)} <span className="text-xs text-surface-500">of {hours(p.plannedMinutes)}</span></div>}
      <div className={`text-xs text-num whitespace-nowrap ${p.unallocatedMinutes > 0 ? 'text-warning-700' : 'text-surface-500'}`}>{hours(p.unallocatedMinutes)} unallocated</div>
      {p.overbookedMinutes > 0 && <Badge tone="danger" title={`${hours(p.overbookedMinutes)} more than the ${by === 'day' ? 'day holds' : 'days hold'}`}>Overbooked</Badge>}
      {p.status === 'CLOSED' && <Badge tone="danger">Closed at zero</Badge>}
      {p.noClockOut && <Badge tone="warning">No clock-out</Badge>}
    </td>
  );
}

/** A range: each person's totals, then their hours by day, week or month. */
export function BusyRange({ data, onOpen }: { data: Workload; onOpen: (r: Busy['recipient']) => void }) {
  const cols = columnsOf(data);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label={`Who is busy, ${data.from} to ${data.to}`}>
          <thead>
            <tr className="text-left text-surface-500 border-b border-surface-200">
              <th className="py-2 pr-2">Person</th><th className="py-2 px-2 text-right">Planned</th><th className="py-2 px-2 text-right">Worked</th><th className="py-2 px-2 text-right">Unallocated</th>
              {cols.map(([from, label]) => <th key={from} className="py-2 px-1.5 text-right font-medium">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.people.map(({ recipient, totals, unallocatedDays, unallocatedFlag, periods }) => (
              <tr key={recipient.id} className="border-b border-surface-100 align-top">
                <td className="py-2 pr-2"><PersonName recipient={recipient} onOpen={() => onOpen(recipient)} />{unallocatedFlag && <div><Badge tone="danger">{unallocatedDays} days unallocated</Badge></div>}</td>
                <td className="py-2 px-2 text-right text-num whitespace-nowrap">{hours(totals.plannedMinutes)}</td>
                <td className="py-2 px-2 text-right text-num whitespace-nowrap">{hours(totals.workedMinutes)}</td>
                <td className="py-2 px-2 text-right"><Unallocated minutes={totals.unallocatedMinutes} provisional={totals.provisional} /></td>
                {cols.map(([from]) => <BusyCell key={from} period={periods.find((x) => x.from === from)} by={data.by} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <HiddenDays from={data} />
    </>
  );
}
