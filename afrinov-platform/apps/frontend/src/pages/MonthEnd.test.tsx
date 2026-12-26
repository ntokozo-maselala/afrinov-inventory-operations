import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockGet, mockCloses, mockPost, mockDownload, mockPdf, signedIn } = vi.hoisted(() => ({ mockGet: vi.fn(), mockCloses: vi.fn(), mockPost: vi.fn(), mockDownload: vi.fn(), mockPdf: vi.fn(), signedIn: { roles: ['STORE_CONTROLLER'] } }));
// The list of closed months (F15-12) is asked for apart from the report, so the report's calls stay countable.
vi.mock('../api/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/client')>(),
  api: { get: (path: string) => (path === '/month-closes' ? mockCloses(path) : mockGet(path)), post: mockPost },
}));
// Signed in as a store controller: no month closing (an Admin's, system audit G1).
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: 'u-1', roles: signedIn.roles } }) }));
vi.mock('../api/exportMonthEnd', () => ({ downloadMonthEnd: mockDownload, downloadMonthEndPdf: mockPdf }));

const { MonthEnd, lastMonth } = await import('./MonthEnd');
const { ToastProvider } = await import('../components/Toast');

const REPORT = {
  month: '2026-09' as string | null, from: '2026-09-01', to: '2026-09-30', generatedAt: '2026-10-09T10:00:00Z', currency: 'ZAR',
  bands: { urgentBelowPercent: 20, warningBelowPercent: 40 },
  categories: [
    { category: 'CONSUMABLES', items: [{}, {}, {}], value: 5489.25, urgent: 1, warning: 0, itemsInStock: 2, used: [], usedValue: 1051.25 },
  ],
  total: { items: 3, itemsInStock: 2, value: 5489.25, urgent: 1, warning: 0, usedValue: 1051.25 },
};
const SEPT = '/reports/month-end?from=2026-09-01&to=2026-09-30';
const renderPage = (url = '/reports/stock-report') => render(<MemoryRouter initialEntries={[url]}><ToastProvider><MonthEnd /></ToastProvider></MemoryRouter>);
const download = () => screen.getByRole('button', { name: 'Download stock report' });
/** Open the Download menu and choose a format. */
const downloadAs = (format: 'Excel (.xlsx)' | 'PDF (.pdf)') => {
  fireEvent.click(download());
  fireEvent.click(screen.getByRole('menuitem', { name: format }));
};

beforeEach(() => { mockCloses.mockReset().mockResolvedValue([]); });

describe('lastMonth', () => {
  it('gives the month just ended, across a year end and a leap February', () => {
    expect(lastMonth('2026-10-09')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(lastMonth('2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(lastMonth('2024-03-10')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });
});

describe('Stock report page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-09T12:00:00Z'));
    mockGet.mockReset().mockResolvedValue(REPORT);
    mockDownload.mockReset().mockResolvedValue(undefined);
    mockPdf.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it('defaults to last month, shows the overview per category, and downloads it', async () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Stock report' })).toBeInTheDocument();
    const overview = within(await screen.findByLabelText('Stock report overview'));
    expect(overview.getByText('Consumables')).toBeInTheDocument();
    expect(screen.getByText('Stock as at the end of 2026-09-30; stock used from 2026-09-01 to 2026-09-30.')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith(SEPT);
    downloadAs('Excel (.xlsx)');
    await waitFor(() => expect(mockDownload).toHaveBeenCalledWith({ from: '2026-09-01', to: '2026-09-30' }));
    downloadAs('PDF (.pdf)');
    await waitFor(() => expect(mockPdf).toHaveBeenCalledWith({ from: '2026-09-01', to: '2026-09-30' }));
  });

  // Project Material Through the Store Roadmap, Phase 2: a project's material in
  // the store is held for it or left from before; only leftovers move (Qodo, PR #143).
  it('says a closed project still holds stock in the store, and that its leftovers move to Stores', async () => {
    mockGet.mockResolvedValue({ ...REPORT, projects: [{ projectNumber: 'AFRI-1325', name: 'Plant upgrade', status: 'COMPLETED', items: 1, itemsInStock: 1, value: 40 }] });
    renderPage();
    const section = within(await screen.findByRole('region', { name: 'Project material still in the store' }));
    expect(section.getByText(/received against each project’s orders and held for it, or left in the store from before./)).toBeInTheDocument();
    expect(section.getByText(/1 completed or cancelled project still holds stock in the store: leftovers move to Stores from Project leftovers./)).toBeInTheDocument();
    expect(section.queryByText(/went straight to site/)).not.toBeInTheDocument();
  });

  it('opens on the dates in the address, and says when stock is as it stands now', async () => {
    renderPage('/reports/stock-report?from=2026-10-05&to=2026-10-09');
    await screen.findByLabelText('Stock report overview');
    expect(mockGet).toHaveBeenCalledWith('/reports/month-end?from=2026-10-05&to=2026-10-09');
    expect(screen.getByLabelText('From')).toHaveValue('2026-10-05');
    expect(screen.getByText('Stock as it stands now; stock used from 2026-10-05 to 2026-10-09.')).toBeInTheDocument();
  });

  // Nothing has happened after today (9 October here), so neither date goes past it.
  it('stops both dates at today, in an older link and when a later date is typed in', async () => {
    renderPage('/reports/stock-report?from=2026-10-05&to=2026-10-31');
    await screen.findByLabelText('Stock report overview');
    expect(mockGet).toHaveBeenCalledWith('/reports/month-end?from=2026-10-05&to=2026-10-09');
    expect(screen.getByLabelText('To')).toHaveValue('2026-10-09');
    expect(screen.getByLabelText('To')).toHaveAttribute('max', '2026-10-09');
    expect(screen.getByLabelText('From')).toHaveAttribute('max', '2026-10-09');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/reports/month-end?from=2026-10-09&to=2026-10-09'));
  });

  it('lets the user choose the dates with From and To, as on Movements', async () => {
    renderPage();
    await screen.findByLabelText('Stock report overview');
    expect(screen.getByLabelText('From')).toHaveValue('2026-09-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-09-30');
    expect(screen.getByLabelText('From')).toHaveAttribute('max', '2026-09-30');
    expect(screen.getByLabelText('To')).toHaveAttribute('min', '2026-09-01');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-07' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-13' } });
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/reports/month-end?from=2026-09-07&to=2026-09-13'));
    await waitFor(() => expect(download()).toBeEnabled());
    downloadAs('Excel (.xlsx)');
    await waitFor(() => expect(mockDownload).toHaveBeenCalledWith({ from: '2026-09-07', to: '2026-09-13' }));
  });

  it.each([
    [{ From: '2026-09-20', To: '2026-09-13' }, 'The start date is after the end date.'],
    [{ From: '', To: '2026-09-30' }, 'Choose a start and an end date.'],
  ])('will not ask for %j', async (dates, message) => {
    renderPage();
    await screen.findByLabelText('Stock report overview');
    for (const [label, value] of Object.entries(dates)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(mockGet).not.toHaveBeenCalledWith(`/reports/month-end?from=${dates.From}&to=${dates.To}`);
    expect(screen.queryByLabelText('Stock report overview')).not.toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(download()).toBeDisabled();
  });
});

describe('Stock report loading and failures', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-09T12:00:00Z'));
    mockGet.mockReset().mockResolvedValue(REPORT);
    mockDownload.mockReset().mockResolvedValue(undefined);
    mockPdf.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it('disables downloads until the chosen period has loaded and discards a stale response', async () => {
    let resolvePrevious!: (value: typeof REPORT) => void;
    let resolveSelected!: (value: typeof REPORT) => void;
    mockGet.mockImplementationOnce(() => new Promise((resolve) => { resolvePrevious = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSelected = resolve; }));
    renderPage();
    expect(download()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-13' } });
    await act(async () => resolvePrevious(REPORT));
    expect(screen.queryByLabelText('Stock report overview')).not.toBeInTheDocument();
    expect(download()).toBeDisabled();
    await act(async () => resolveSelected({ ...REPORT, month: null, to: '2026-09-13' }));
    expect(download()).toBeEnabled();
  });

  it('shows a report failure and retries the chosen period', async () => {
    // A retryable failure: the approved copy is shown (not raw server text) and
    // the retry reloads the chosen period.
    mockGet.mockRejectedValueOnce({ code: 'SERVICE_UNAVAILABLE', message: 'Internal detail: upstream refused' });
    renderPage();
    expect(await screen.findByText("We're having trouble connecting")).toBeInTheDocument();
    expect(screen.queryByText('Internal detail: upstream refused')).not.toBeInTheDocument();
    expect(download()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByLabelText('Stock report overview');
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet).toHaveBeenLastCalledWith(SEPT);
    expect(screen.queryByText("We're having trouble connecting")).not.toBeInTheDocument();
  });

  it('prevents duplicate downloads while pending and recovers after a failure', async () => {
    let rejectDownload!: (reason: Error) => void;
    mockDownload.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectDownload = reject; }));
    renderPage();
    await screen.findByLabelText('Stock report overview');
    const button = download();
    downloadAs('Excel (.xlsx)');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mockDownload).toHaveBeenCalledTimes(1);
    await act(async () => rejectDownload(new Error('Network unavailable')));
    const notifications = within(screen.getByRole('region', { name: 'Notifications' }));
    expect(notifications.getByText('Download failed')).toBeInTheDocument();
    expect(notifications.getByText('Network unavailable')).toBeInTheDocument();
    expect(button).toBeEnabled();
    downloadAs('Excel (.xlsx)');
    await waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(button).toBeEnabled());
  });
});

// System audit G1: a closed month keeps its figures; an Admin closes one that is over.
describe('closing a month', () => {
  beforeEach(() => { signedIn.roles = ['STORE_CONTROLLER']; mockPost.mockReset().mockResolvedValue({ month: '2026-09' }); });

  it('says a closed month shows the figures kept when it was closed', async () => {
    mockGet.mockReset().mockResolvedValue({ ...REPORT, valuedAt: 'CLOSED', closed: { month: '2026-09', closedAt: '2026-10-02T08:00:00.000Z', closedBy: 'Thandi' } });
    renderPage(`/reports/stock-report?from=2026-09-01&to=2026-09-30`);
    expect(await screen.findByText('September 2026 is closed')).toBeInTheDocument();
    expect(screen.getByText(/kept when it was closed on .* by Thandi/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open it again' })).not.toBeInTheDocument();
  });

  it('lets an Admin close a month that is over, and says an open one is valued at today\'s prices', async () => {
    signedIn.roles = ['ADMIN'];
    mockGet.mockReset().mockResolvedValue({ ...REPORT, valuedAt: 'TODAY', closed: null });
    renderPage(`/reports/stock-report?from=2026-09-01&to=2026-09-30`);
    expect(await screen.findByText(/Valued at today's unit prices: closing the month keeps these figures/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close September 2026' }));
    // Asked first: only an Admin can open it again (F15-5).
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/won't move September 2026's figures/)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close September 2026' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/month-closes', { month: '2026-09' }));
  });

  it('cancels a close without closing anything', async () => {
    signedIn.roles = ['ADMIN'];
    mockGet.mockReset().mockResolvedValue({ ...REPORT, valuedAt: 'TODAY', closed: null });
    renderPage('/reports/stock-report?from=2026-09-01&to=2026-09-30');
    fireEvent.click(await screen.findByRole('button', { name: 'Close September 2026' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockPost).not.toHaveBeenCalled();
  });

  // F15-6: closed in another tab meanwhile. The page reloads to the kept figures, with no raw message.
  it('reloads when the month was closed meanwhile, instead of showing the refusal', async () => {
    signedIn.roles = ['ADMIN'];
    const kept = { ...REPORT, valuedAt: 'CLOSED', closed: { month: '2026-09', closedAt: '2026-12-26T12:05:00.000Z', closedBy: 'System Administrator' } };
    mockGet.mockReset().mockResolvedValueOnce({ ...REPORT, valuedAt: 'TODAY', closed: null }).mockResolvedValue(kept);
    mockPost.mockReset().mockRejectedValue({ code: 'CONFLICT', message: 'September 2026 is closed already.', status: 409 });
    renderPage('/reports/stock-report?from=2026-09-01&to=2026-09-30');
    fireEvent.click(await screen.findByRole('button', { name: 'Close September 2026' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close September 2026' }));
    expect(await screen.findByText('September 2026 is closed')).toBeInTheDocument();
    expect(screen.getByText(/by System Administrator/)).toBeInTheDocument();
    expect(screen.getByText('September 2026 was changed meanwhile')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close September 2026' })).not.toBeInTheDocument();
  });

  // F15-2: a range over closed months says their stock used is at the prices kept.
  it('says which months of a range are valued at kept prices', async () => {
    mockGet.mockReset().mockResolvedValue({ ...REPORT, month: null, from: '2026-08-01', to: '2026-09-30', valuedAt: 'TODAY', closed: null, keptMonths: ['2026-08', '2026-09'] });
    renderPage('/reports/stock-report?from=2026-08-01&to=2026-09-30');
    expect(await screen.findByText("Stock valued at today's unit prices; stock used in August 2026, September 2026 at the prices kept when they were closed.")).toBeInTheDocument();
  });

  // F15-12: the closed months, newest first, each opening its kept report.
  it('lists the closed months and opens one', async () => {
    // Given oldest first: the page still lists the newest first.
    mockCloses.mockResolvedValue([{ month: '2026-08', closedAt: '2026-09-01T06:00:00.000Z', closedBy: 'Admin' }, { month: '2026-09', closedAt: '2026-10-01T06:00:00.000Z', closedBy: 'Admin' }]);
    mockGet.mockReset().mockResolvedValue({ ...REPORT, valuedAt: 'TODAY', closed: null });
    renderPage('/reports/stock-report?from=2026-09-01&to=2026-09-30');
    const list = (await screen.findByText('Closed months:')).parentElement!;
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['September 2026', 'August 2026']);
    fireEvent.click(screen.getByRole('button', { name: 'August 2026' }));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/reports/month-end?from=2026-08-01&to=2026-08-31'));
  });

  it('keeps every closed month one click away past the latest year', async () => {
    const months = Array.from({ length: 14 }, (_, n) => ({ month: `20${25 + Math.floor((n + 10) / 12)}-${String(((n + 10) % 12) + 1).padStart(2, '0')}`, closedAt: '2026-10-01T06:00:00.000Z', closedBy: 'Admin' }));
    mockCloses.mockResolvedValue(months);
    mockGet.mockReset().mockResolvedValue({ ...REPORT, valuedAt: 'TODAY', closed: null });
    renderPage('/reports/stock-report?from=2026-09-01&to=2026-09-30');
    fireEvent.click(await screen.findByRole('button', { name: 'Show 2 earlier' }));
    fireEvent.click(screen.getByRole('button', { name: 'November 2025' }));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/reports/month-end?from=2025-11-01&to=2025-11-30'));
  });

  it('says when the list of closed months failed to load, and tries again', async () => {
    mockCloses.mockRejectedValueOnce(Object.assign(new Error('down'), { code: 'SERVICE_UNAVAILABLE', status: 503 })).mockResolvedValue([{ month: '2026-09', closedAt: '2026-10-01T06:00:00.000Z', closedBy: 'Admin' }]);
    mockGet.mockReset().mockResolvedValue({ ...REPORT, valuedAt: 'TODAY', closed: null });
    renderPage('/reports/stock-report?from=2026-09-01&to=2026-09-30');
    expect(await screen.findByText(/The list of closed months could not be loaded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'September 2026' })).toBeInTheDocument();
  });
});

describe('what the overview says beside its figures', () => {
  // F15-3, F15-4, F15-11.
  it('marks unpriced items, tools on loan, and a project whose status has changed since', async () => {
    mockGet.mockReset().mockResolvedValue({
      ...REPORT,
      categories: [
        { ...REPORT.categories[0], unpriced: 1, usedUnpriced: 2 },
        { category: 'TOOLS', items: [{}], value: 2100, urgent: 0, warning: 0, itemsInStock: 1, used: [], usedValue: 0, onLoan: 2 },
      ],
      total: { ...REPORT.total, unpriced: 1, usedUnpriced: 2 },
      projects: [{ projectNumber: 'SAMPLE-730', name: 'Chute repair', status: 'ACTIVE', statusNow: 'COMPLETED', items: 1, itemsInStock: 1, value: 1350 }],
    });
    renderPage('/reports/stock-report?from=2026-09-01&to=2026-09-30');
    const overview = await screen.findByLabelText('Stock report overview');
    expect(within(overview).getAllByText('+ 1 without a price')).toHaveLength(2);
    expect(within(overview).getAllByText('+ 2 without a price')).toHaveLength(2);
    expect(within(overview).getByText('2 on loan: counted towards Required Stock, not in stock or value')).toBeInTheDocument();
    expect(screen.getByText('(active then; completed now)')).toBeInTheDocument();
  });
});

// F15-9: without the reports permission the page says so and asks for nothing.
describe('without the reports permission', () => {
  it('shows a clear page and reads nothing', async () => {
    signedIn.roles = ['HR'];
    mockGet.mockReset();
    mockCloses.mockClear();
    renderPage('/reports/stock-report?from=2026-09-01&to=2026-09-30');
    expect(screen.getByText('Your role cannot see the stock report')).toBeInTheDocument();
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
    // Neither the report nor the list of closed months is asked for.
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockCloses).not.toHaveBeenCalled();
    signedIn.roles = ['STORE_CONTROLLER'];
  });
});
