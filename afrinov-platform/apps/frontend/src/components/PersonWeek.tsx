// One person's week, Monday to Sunday (ADR-074, C-6): their own under My week,
// or anyone's for those who see who is busy. Whose it is comes from the server,
// whatever is asked for, and so does whether a day's card may be opened.
import { useApi } from '../hooks/useApi';
import { addDays, startOfWeek } from '../lib/dates';
import { formatDay } from '../lib/projectSchedule';
import { CARD_STATUS_LABEL, CARD_STATUS_TONE, hours, overUnder, showsDay, type Workload } from '../lib/jobCards';
import { Badge } from './Badge';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { Field, Input } from './Field';
import { HiddenDays } from './HiddenDays';
import { Icon } from './Icon';
import { Loaded } from './Loaded';
import { Unallocated } from './Unallocated';

interface PersonWeekProps {
  /** Someone else; left out, whoever is signed in. */
  person?: { id: string; name: string };
  /** Any day of the week shown. */
  date: string;
  onDate: (day: string) => void;
  onOpenCard?: (cardId: string) => void;
}

export function PersonWeek({ person, date, onDate, onOpenCard }: PersonWeekProps) {
  const monday = startOfWeek(date);
  const path = `/job-cards/workload?from=${monday}&to=${addDays(monday, 6)}${person ? `&recipientId=${person.id}` : ''}`;
  const week = useApi<Workload>(path);
  return (
    <section>
      <div className="flex items-end gap-2 mb-4">
        <Button size="sm" variant="ghost" onClick={() => onDate(addDays(monday, -7))} aria-label="Week before"><Icon.ChevronLeft size={14} /></Button>
        <Field label="Week of" htmlFor="person-week"><Input id="person-week" type="date" value={date} onChange={(e) => e.target.value && onDate(e.target.value)} /></Field>
        <Button size="sm" variant="ghost" onClick={() => onDate(addDays(monday, 7))} aria-label="Week after"><Icon.ChevronRight size={14} /></Button>
      </div>
      <Loaded from={week} path={path}>
        {(d) => {
          const them = d.people[0];
          if (!them) return <EmptyState title="No job cards this week" description={person ? undefined : 'Your days appear here once you have a card.'} />;
          const row = (f: (typeof them)['totals']) => (
            <>
              <td className="py-2 px-1 text-right text-num">{hours(f.plannedMinutes)}</td>
              <td className="py-2 px-1 text-right text-num">{hours(f.workedMinutes)}</td>
              <td className="py-2 px-1 text-right text-num">{overUnder(f.varianceMinutes)}</td>
              <td className="py-2 pl-1 text-right"><Unallocated minutes={f.unallocatedMinutes} provisional={f.provisional} /></td>
            </>
          );
          return (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" aria-label={person ? `${person.name}'s week` : 'My week'}>
                  <thead>
                    <tr className="text-left text-surface-500 border-b border-surface-200">
                      <th className="py-2 pr-1">Day</th><th className="py-2 px-1 text-right">Planned</th><th className="py-2 px-1 text-right">Worked</th>
                      <th className="py-2 px-1 text-right">Over or under</th><th className="py-2 pl-1 text-right">Unallocated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {them.periods.filter((p) => showsDay(d, p.from)).map((p) => (
                      <tr key={p.from} className="border-b border-surface-100">
                        <td className="py-2 pr-1"><div className="whitespace-nowrap">{onOpenCard && p.cardId ? <button type="button" className="text-brand-600 hover:underline" onClick={() => onOpenCard(p.cardId!)} aria-label={`Open the job card of ${formatDay(p.from)}`}>{formatDay(p.from)}</button> : formatDay(p.from)}</div>{p.status ? <Badge tone={CARD_STATUS_TONE[p.status]}>{CARD_STATUS_LABEL[p.status]}</Badge> : <Badge tone="neutral">To come</Badge>}</td>
                        {row(p)}
                      </tr>
                    ))}
                    <tr className="font-medium"><td className="py-2 pr-1">Week</td>{row(them.totals)}</tr>
                  </tbody>
                </table>
              </div>
              <HiddenDays from={d} />
            </>
          );
        }}
      </Loaded>
    </section>
  );
}
