// Clock times from the clocking system's Excel file (ADR-073). HR says once who
// each person in it is, checks the times, and saves them a day at a time.
import { useState } from 'react';
import { Alert } from './Alert';
import { Badge } from './Badge';
import { Button } from './Button';
import { Select } from './Field';
import { ClockInput, ClockProblem, nightText } from './ClockInput';
import { useToast } from './Toast';
import { api } from '../api/client';
import { errorToast } from '../lib/errorPresentation';
import { formatDay } from '../lib/projectSchedule';
import { ABSENCE_LABEL, LONG_SHIFT_HOURS, hours, shiftMinutes, type ClockDay } from '../lib/jobCards';
import { checkClock, typeClock } from '../lib/clockTime';
import { ClockFileError, dayBefore, personKey, readClockFile, shiftsOf, suggestPerson, type ClockFile, type ClockFilePerson } from '../lib/clockFile';

const LEFT_OUT = 'LEFT_OUT';
/** Days read from the server at a time. */
const AT_ONCE = 6;
interface Known { personNo: string; name: string; recipientId: string | null }
interface Opened { file: ClockFile; days: Map<string, ClockDay>; people: Array<{ id: string; name: string }>; known: Map<string, string> }
interface Row { id: string; recipientId: string; name: string; day: string; in: string; out: string; /** HR has said it is a night shift. */ night: boolean; notes: string[]; tick: boolean; saved: boolean; locked: boolean }

/** What the file says of each person and day, beside what is loaded already. */
function rowsOf(o: Opened, who: Record<string, string>): Row[] {
  const rows: Row[] = [];
  for (const person of o.people) {
    const keys = o.file.people.filter((p) => who[p.key] === person.id).map((p) => p.key);
    if (!keys.length) continue;
    const on = (day: string) => o.days.get(day)?.people.find((p) => p.recipient.id === person.id);
    const loaded = (day: string) => { const p = on(day); return p?.clockIn ? { in: p.clockIn, out: p.clockOut ?? '' } : undefined; };
    for (const [day, s] of shiftsOf(o.file.scans.filter((x) => keys.includes(x.person)), loaded)) {
      const old = loaded(day);
      const here = on(day);
      // A gap in the file never undoes a time HR has put right.
      const times = { in: s.in || old?.in || '', out: s.out || old?.out || '' };
      const saved = !!old && old.in === times.in && old.out === times.out;
      const differs = !!old && (old.in !== times.in || (!!old.out && old.out !== times.out));
      const notes = s.notes.filter((n) => !(n.startsWith('No check-out') && times.out) && !(n === 'No check-in' && times.in));
      if (here?.locked) notes.unshift('Timesheet approved, so the times stay');
      else if (differs) notes.unshift(`Saved now as ${old.in} to ${old.out || 'no time out'}`);
      if (here?.absence) notes.unshift(`${ABSENCE_LABEL[here.absence]}: saving clears it`);
      rows.push({ id: `${person.id} ${day}`, recipientId: person.id, name: person.name, day, ...times, night: false, notes, saved, locked: !!here?.locked, tick: !differs && !here?.absence && !!times.in });
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
}

export function ClockUpload({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [busy, setBusy] = useState(false);

  async function open(chosen: File | undefined) {
    if (!chosen) return;
    setBusy(true);
    try {
      const file = await readClockFile(chosen);
      // The day before each, too: a night shift ends on it.
      const wanted = [...new Set(file.days.flatMap((d) => [dayBefore(d), d]))];
      const known = await api.get<{ people: Known[] }>('/clocking-people');
      const days: ClockDay[] = [];
      for (let i = 0; i < wanted.length; i += AT_ONCE) days.push(...await Promise.all(wanted.slice(i, i + AT_ONCE).map((d) => api.get<ClockDay>(`/clock-times/${d}`))));
      const people = new Map(days.flatMap((d) => d.people.map((p) => [p.recipient.id, p.recipient] as const)));
      setOpened({
        file, days: new Map(days.map((d) => [d.workDate, d])),
        people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
        known: new Map(known.people.map((k) => [personKey(k.personNo, k.name), k.recipientId ?? LEFT_OUT])),
      });
    } catch (err) {
      if (err instanceof ClockFileError) toast.error('That file can’t be used', err.message);
      else { const t = errorToast(err); toast.error(t.title, t.description); }
    } finally {
      setBusy(false);
    }
  }

  if (opened) return <CheckFile opened={opened} onClose={() => setOpened(null)} onSaved={() => { setOpened(null); onSaved(); }} />;
  return (
    <div className="surface-card p-4 mb-6">
      <label htmlFor="clock-file" className="font-medium block mb-1">Upload the clocking file</label>
      <p className="text-sm text-surface-600 mb-3">The Person Authentication Record, as it comes from the clocking system. You check it before anything is saved.</p>
      <input id="clock-file" type="file" accept=".xlsx" className="text-sm file:mr-3 file:px-3 file:py-2 file:rounded-md file:border file:border-solid file:border-surface-300 file:font-medium file:cursor-pointer" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void open(f); }} />
      {busy && <p className="text-sm text-surface-600 mt-2" role="status">Reading it…</p>}
    </div>
  );
}

function CheckFile({ opened, onClose, onSaved }: { opened: Opened; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { file, people, known } = opened;
  /** Who they were said to be before, if that person is still on job cards. */
  const before = (p: ClockFilePerson) => {
    const k = known.get(p.key);
    return k && (k === LEFT_OUT || people.some((x) => x.id === k)) ? k : '';
  };
  const [who, setWho] = useState<Record<string, string>>(() => Object.fromEntries(file.people.map((p) => [p.key, before(p) || suggestPerson(p, file.people, people)])));
  const [changes, setChanges] = useState<Record<string, Partial<Pick<Row, 'in' | 'out' | 'night' | 'tick'>>>>({});
  /** The box being typed in: it isn't called wrong until it is left. */
  const [typing, setTyping] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const newPeople = file.people.filter((p) => !before(p));
  const oldPeople = file.people.filter((p) => before(p));
  const toLink = file.people.filter((p) => who[p.key] && who[p.key] !== known.get(p.key));
  const rows = rowsOf(opened, who).map((r) => ({ ...r, ...changes[r.id] }));
  const shown = rows.filter((r) => !r.saved);
  const ticked = shown.filter((r) => r.tick && !r.locked);
  const unready = ticked.filter((r) => !r.in || !checkClock(r).ok);
  const atWork = (r: Row) => { const c = checkClock(r); return c.ok && c.in && c.out ? shiftMinutes(c.in, c.out, c.night) : 0; };
  const isLong = (r: Row) => atWork(r) > LONG_SHIFT_HOURS * 60;
  const long = ticked.filter(isLong);
  const undecided = file.people.filter((p) => !who[p.key]).length;
  // One person under two names is usually a slip of the list.
  const doubled = people.flatMap((x) => {
    const names = file.people.filter((p) => who[p.key] === x.id).map((p) => p.name);
    return new Set(names.map((n) => n.toLowerCase())).size > 1 ? [`${x.name} is chosen for ${names.join(' and ')}`] : [];
  });
  const change = (id: string, c: Partial<Row>) => { setConfirming(false); setChanges((was) => ({ ...was, [id]: { ...was[id], ...c } })); };
  /** Times typed beside someone belong to whoever was chosen then. */
  const choosePerson = (key: string, id: string) => { setConfirming(false); setChanges({}); setWho((was) => ({ ...was, [key]: id })); };

  async function save() {
    if (long.length && !confirming) { setConfirming(true); return; }
    setBusy(true);
    let done = 0;
    let at = '';
    try {
      if (toLink.length) await api.put('/clocking-people', { people: toLink.map((p) => ({ personNo: p.personNo, name: p.name, recipientId: who[p.key] === LEFT_OUT ? null : who[p.key] })) });
      for (const day of new Set(ticked.map((r) => r.day))) {
        at = day;
        const mine = ticked.filter((r) => r.day === day);
        await api.put(`/clock-times/${day}`, { people: mine.flatMap((r) => {
          const c = checkClock(r);
          return c.ok ? [{ recipientId: r.recipientId, clockIn: c.in, clockOut: c.out || null, ...(c.night ? { night: true } : {}), ...(isLong(r) ? { long: true } : {}) }] : [];
        }) });
        done += mine.length;
      }
      toast.success(done ? `Clock times saved: ${done}.` : 'Saved who is who.');
      onSaved();
    } catch (err) {
      const t = errorToast(err);
      toast.error(at ? `${formatDay(at)}: ${t.title}` : t.title, [t.description, done ? 'The days before it are saved.' : ''].filter(Boolean).join(' '));
      setConfirming(false);
      setBusy(false);
    }
  }

  const choose = (list: ClockFilePerson[]) => (
    <div className="grid gap-2 mt-3 max-w-2xl">
      {list.map((p) => (
        <div key={p.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label htmlFor={`who-${p.key}`} className="w-64 text-sm"><span className="font-medium">{p.name}</span> <span className="text-surface-500">{p.personNo}</span></label>
          <div className="w-56">
            <Select id={`who-${p.key}`} disabled={busy} value={who[p.key]} onChange={(e) => choosePerson(p.key, e.target.value)}>
              <option value="">Not decided</option>
              {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value={LEFT_OUT}>Not on job cards</option>
            </Select>
          </div>
          {!before(p) && who[p.key] && who[p.key] === suggestPerson(p, file.people, people) && <Badge tone="info">Suggested: check it</Badge>}
        </div>
      ))}
    </div>
  );

  return (
    <section className="surface-card p-4 mb-6" aria-label="The clocking file">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Check the clocking file</h2>
          <p className="text-sm text-surface-600">{file.days.length === 1 ? formatDay(file.days[0]!) : `${formatDay(file.days[0]!)} to ${formatDay(file.days.at(-1)!)}`}, {file.people.length} {file.people.length === 1 ? 'person' : 'people'}. Nothing is saved yet.</p>
        </div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      </div>

      {newPeople.length > 0 && (
        <div className="mt-5">
          <h3 className="font-medium">1. Who is who?</h3>
          <p className="text-sm text-surface-600">You say this once for each person. Someone missing from the list needs a trade on Recipients first.</p>
          {choose(newPeople)}
        </div>
      )}
      {oldPeople.length > 0 && (
        <details className="mt-4">
          <summary className="text-sm font-medium cursor-pointer">{oldPeople.length} matched before</summary>
          {choose(oldPeople)}
        </details>
      )}
      {doubled.length > 0 && <Alert tone="warning" title="One person under two names" className="mt-4"><p>{doubled.join('; ')}. Is that right?</p></Alert>}

      <h3 className="font-medium mt-5">{newPeople.length > 0 ? '2. ' : ''}Check the times</h3>
      {shown.length === 0 ? <p className="text-sm text-surface-600 mt-1">{rows.length ? 'All of these are saved already.' : 'No times yet: say who someone is first.'}</p> : (
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-sm" aria-label="Times in the file">
            <thead><tr className="text-left text-surface-500 border-b border-surface-200"><th className="py-2 pr-2">Save</th><th className="py-2 px-2">Day</th><th className="py-2 px-2">Person</th><th className="py-2 px-2">Time in</th><th className="py-2 px-2">Time out</th><th className="py-2 px-2">To check</th></tr></thead>
            <tbody>
              {shown.map((r) => {
                const c = checkClock(r);
                const wrong = r.tick && !r.locked && !c.ok && typing !== `${r.id} ${c.box}` ? c : null;
                const state = `check-${r.recipientId}-${r.day}`;
                const retype = (k: 'in' | 'out', v: string) => { const { in: from, out, night } = typeClock(r, k, v); change(r.id, { in: from, out, night, tick: true }); };
                return <tr key={r.id} className="border-b border-surface-100">
                  <td className="py-2 pr-2"><input type="checkbox" className="h-4 w-4" checked={r.tick && !r.locked} disabled={r.locked || busy} onChange={(e) => change(r.id, { tick: e.target.checked })} aria-label={`Save ${r.name}, ${r.day}`} /></td>
                  <td className="py-2 px-2 whitespace-nowrap">{formatDay(r.day)}</td>
                  <td className="py-2 px-2 font-medium">{r.name}</td>
                  <td className="py-2 px-2" onInput={() => setTyping(`${r.id} in`)} onBlur={() => setTyping(null)}><ClockInput disabled={r.locked || busy} value={r.in} onChange={(v) => retype('in', v)} label={`File time in, ${r.name}, ${r.day}`} invalid={wrong?.box === 'in'} describedBy={state} /></td>
                  <td className="py-2 px-2" onInput={() => setTyping(`${r.id} out`)} onBlur={() => setTyping(null)}><ClockInput disabled={r.locked || busy} value={r.out} onChange={(v) => retype('out', v)} label={`File time out, ${r.name}, ${r.day}`} invalid={wrong?.box === 'out'} describedBy={state} /></td>
                  <td className="py-2 px-2" id={state} aria-live="polite">
                    {r.notes.map((n) => <div key={n}>{n}</div>)}
                    {r.tick && !r.in && !r.out && <div className="text-danger-700">Give a time in.</div>}
                    {wrong && <ClockProblem check={wrong} day={r.day} name={r.name} onNight={() => change(r.id, { night: true })} />}
                    {c.ok && c.night && <div>{nightText(c.out, r.day)}</div>}
                    {isLong(r) && <div>{hours(atWork(r))} at work</div>}
                    {r.in && !r.out && <div className="text-surface-500">Counts as zero until there is a time out</div>}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > 0 && rows.length > shown.length && <p className="text-sm text-surface-600 mt-2">{rows.length - shown.length} more saved already.</p>}
      {unready.length > 0 && !typing && <Alert tone="warning" title="Some times need fixing" className="mt-4"><p>{unready.map((r) => r.name).join(', ')}: put right what is beside each, or untick them.</p></Alert>}
      {confirming && (
        <Alert tone="warning" title={`Over ${LONG_SHIFT_HOURS} hours at work`} className="mt-4">
          <p>{long.map((r) => `${r.name}, ${hours(atWork(r))}`).join('; ')}. Are these right?</p>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-3 mt-4">
        <Button variant="primary" loading={busy} disabled={unready.length > 0 || (ticked.length === 0 && toLink.length === 0)} onClick={() => void save()}>
          {confirming ? 'They are right, save' : ticked.length ? `Save clock times (${ticked.length})` : 'Save who is who'}
        </Button>
        {undecided > 0 && <span className="text-sm text-surface-600">{undecided} not decided, so left out this time</span>}
      </div>
    </section>
  );
}
