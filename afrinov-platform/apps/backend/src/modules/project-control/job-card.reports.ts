// What job cards tell management (ADR-073): why a schedule is late. Who is busy is workload.service.ts.
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { dayKey, workingDaysBetween } from '../../shared/working-days.js';
import { planSettings } from '../operations/schedule-plan.service.js';

export const JobCardReports = {
  /** Why a schedule under way is late: each step late of its own accord, the reasons given, and the steps it pushes. What people wrote, and their names, only for those who see time or manage the project. */
  async delays(scheduleId: string, viewer: { id: string; seesTime: boolean }) {
    const schedule = await prisma.projectSchedule.findUnique({
      where: { id: scheduleId },
      select: { status: true, project: { select: { managerId: true } }, steps: { orderBy: { position: 'asc' }, include: { after: { select: { afterId: true } }, order: { select: { status: true } } } } },
    });
    if (!schedule) throw Errors.notFound('Schedule');
    if (schedule.status !== 'ACTIVE') return [];
    const { closed } = await planSettings();
    const { steps } = schedule;
    const late = new Map(steps.map((s) => {
      const end = s.progress >= 100 ? s.actualEnd : s.forecastEnd;
      return [s.id, s.baselineEnd && end ? Math.max(0, workingDaysBetween(s.baselineEnd, end, closed)) : 0];
    }));
    const causes = steps.filter((s) => late.get(s.id)! > Math.max(0, ...s.after.map((a) => late.get(a.afterId) ?? 0)));
    const seesReasons = viewer.seesTime || schedule.project.managerId === viewer.id;
    const lines = !seesReasons ? [] : await prisma.jobCardLine.findMany({
      where: {
        stepId: { in: causes.map((s) => s.id) },
        OR: [{ card: { status: 'CLOSED', dayOff: false } }, { card: { status: 'APPROVED' }, reason: { not: null }, outcome: { not: 'FINISHED' } }],
      },
      select: { stepId: true, reason: true, card: { select: { status: true, workDate: true, recipient: { select: { name: true } } } } },
      orderBy: { card: { workDate: 'desc' } },
    });
    const following = (id: string, seen = new Set<string>()): Set<string> => {
      for (const s of steps) {
        if (!seen.has(s.id) && s.after.some((a) => a.afterId === id)) { seen.add(s.id); following(s.id, seen); }
      }
      return seen;
    };
    return causes.map((s) => {
      const pushed = following(s.id);
      const reasons = lines.filter((l) => l.stepId === s.id).slice(0, 3).map((l) => {
        const when = dayKey(l.card.workDate);
        return l.card.status === 'CLOSED' ? `${l.card.recipient.name} sent no timesheet for ${when}` : `"${l.reason}" (${l.card.recipient.name}, ${when})`;
      });
      if (s.order && s.order.status !== 'RECEIVED' && s.progress < 100) reasons.unshift('Not received by Stores');
      return {
        stepId: s.id, stepName: s.name, daysLate: late.get(s.id)!, reasons,
        delays: steps.filter((x) => pushed.has(x.id) && late.get(x.id)! > 0).map((x) => x.name),
      };
    });
  },
};
