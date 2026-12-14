// Unallocated time, the one way it is shown (ADR-074): the server's figure, and
// whether it may still change.
import { Badge } from './Badge';
import { hours } from '../lib/jobCards';

export function Unallocated({ minutes, provisional }: { minutes: number; provisional: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      <span className={`text-num whitespace-nowrap ${minutes > 0 ? 'font-medium text-warning-700' : ''}`}>{hours(minutes)}</span>
      {provisional && <Badge tone="neutral">Provisional</Badge>}
    </span>
  );
}
