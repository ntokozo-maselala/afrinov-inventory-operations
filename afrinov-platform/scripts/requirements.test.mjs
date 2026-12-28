// Tests for the requirements tool (QA-07): the catalogue page, the check, and
// the real catalogue's shape. Run with `npm run docs:test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCatalogue, renderMatrix, problemsOf, handTraceFile, missingHandTraces, trace } from './requirements.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const tiny = {
  BASELINE: { commit: 'abc12345', date: '1 January 2027', branch: 'main' },
  CONTEXT: [['What it is', 'A | test']],
  ROLES: [['ADMIN', 'Administrator', 'Everything']],
  AREAS: [{
    id: 'a', code: 'AUTH', title: 'Access', intro: 'Who gets in.',
    reqs: [
      { id: 'AUTH-01', title: 'Sign in', text: 'With a password.', rules: ['Same answer for a wrong password.'], src: ['modules/identity/auth.routes.ts'] },
      { id: 'AUTH-02', title: 'Landing page', text: 'By role.', note: 'No screen yet.', status: 'partial', tests: ['frontend src/App.landing.test.tsx'] },
    ],
  }],
  NFR: [{ id: 'security', title: 'Security', items: [['NFR-SEC-01', 'Secrets are required.', 'shared/config.ts'], ['NFR-SEC-02', 'A path like a\\|b.', 'x.ts', 'partial']] }],
  LIFECYCLES: [{ name: 'Order', states: ['Draft', 'Approved'], side: 'Cancelled' }],
  GAPS: [['High', 'One person', 'A gap.', 'AUTH-01']],
};

test('the catalogue page holds every part, its rules, sources and hand traces', () => {
  const page = renderCatalogue(tiny);
  assert.match(page, /^# Requirements catalogue/);
  assert.match(page, /\*\*Baseline:\*\* `abc12345`, 1 January 2027/);
  assert.match(page, /## AUTH: Access\n\nWho gets in\./);
  assert.match(page, /### AUTH-01: Sign in\n\nWith a password\.\n\n- Same answer for a wrong password\.\n\n\*\*Where:\*\* `modules\/identity\/auth\.routes\.ts`/);
  assert.match(page, /### AUTH-02: Landing page\n\n\*\*Status:\*\* partial/);
  assert.match(page, /\*\*Tested by\*\* \(traced by hand\): `frontend src\/App\.landing\.test\.tsx`/);
  assert.match(page, /\| What it is \| A \\\| test \|/, 'a pipe in a cell is escaped');
  assert.match(page, /\| NFR-SEC-01 \| Secrets are required\. \| shared\/config\.ts \|/);
  assert.match(page, /\*Note:\* No screen yet\./, "a requirement's note is kept");
  assert.match(page, /\| NFR-SEC-02 \| A path like a\\\\\\\|b\. \(\*\*partial\*\*\) \| x\.ts \|/, 'a backslash before a pipe is escaped too, and the status kept');
  assert.match(page, /\| Order \| Draft → Approved \| Cancelled \|/);
  assert.match(page, /\| High \| One person \| A gap\. \| AUTH-01 \|/);
});

test('the check passes a page and matrix in step, and names what is out of step', () => {
  const rows = [{ id: 'AUTH-01', title: 'Sign in', status: 'built', level: 'Unit', it: [], unit: ['x.test.ts'] }, { id: 'AUTH-02', title: 'Landing page', status: 'partial', level: 'Frontend', it: [], unit: [] }];
  const matrix = renderMatrix(tiny, { rows, routes: [] });
  assert.deepEqual(problemsOf(tiny, renderCatalogue(tiny), matrix), []);
  const edited = renderCatalogue(tiny).replace('With a password.', 'With a pass phrase.');
  assert.match(problemsOf(tiny, edited, matrix).join(), /doesn't match/);
  const short = renderMatrix(tiny, { rows: rows.slice(0, 1), routes: [] });
  assert.match(problemsOf(tiny, renderCatalogue(tiny), short).join(), /missing AUTH-02; not in the catalogue none/);
  const twice = renderMatrix(tiny, { rows: [...rows, rows[0]], routes: [] });
  assert.match(problemsOf(tiny, renderCatalogue(tiny), twice).join(), /lists AUTH-01 more than once/);
  const renamed = renderMatrix(tiny, { rows: [{ ...rows[0], title: 'Log in' }, rows[1]], routes: [] });
  assert.match(problemsOf(tiny, renderCatalogue(tiny), renamed).join(), /gives AUTH-01 another name or status/);
  const restated = renderMatrix(tiny, { rows: [rows[0], { ...rows[1], status: 'built' }], routes: [] });
  assert.match(problemsOf(tiny, renderCatalogue(tiny), restated).join(), /gives AUTH-02 another name or status/);
  const piped = { ...tiny, AREAS: [{ ...tiny.AREAS[0], reqs: [{ ...tiny.AREAS[0].reqs[0], title: 'In | out \\ back' }] }] };
  assert.deepEqual(problemsOf(piped, renderCatalogue(piped), renderMatrix(piped, { rows: [{ ...rows[0], title: 'In | out \\ back' }], routes: [] })), []);
  const lower = matrix.replace(/(\| AUTH-02 \|[^\n]*\n)/, '$1| auth-03 | Stray | Unit | — | — |\n');
  assert.match(problemsOf(tiny, renderCatalogue(tiny), lower).join(), /not in the catalogue auth-03/);
  const untraced = renderMatrix(tiny, { rows: [rows[0], { ...rows[1], level: 'No automated test traced' }], routes: [] });
  assert.match(problemsOf(tiny, renderCatalogue(tiny), untraced).join(), /leaves AUTH-02 untraced/);
});

test('the real catalogue: unique ids, every requirement with a text and a source or a hand trace', async () => {
  const c = await import(pathToFileURL(resolve(here, '../../docs/quality-assurance/requirements/catalogue.mjs')).href);
  const ids = [...c.AREAS.flatMap((a) => a.reqs.map((r) => r.id)), ...c.NFR.flatMap((g) => g.items.map((i) => i[0]))];
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'ids are unique');
  for (const a of c.AREAS) for (const r of a.reqs) {
    assert.ok(r.text?.trim(), `${r.id} has a text`);
    assert.ok(r.src?.length || r.tests?.length, `${r.id} says where it lives or what tests it`);
    for (const s of [...(r.src ?? []), ...(r.tests ?? [])]) assert.ok(typeof s === 'string' && s.trim(), `${r.id} names no empty source or test`);
  }
  for (const g of c.NFR) for (const [id, text, where, status] of g.items) {
    assert.match(id, /^NFR-[A-Z]+-\d+$/, `${id} is an NFR id`);
    assert.ok(text?.trim(), `${id} has a text`);
    assert.ok(where?.trim(), `${id} says where it lives`);
    assert.ok(status === undefined || ['built', 'partial', 'gap'].includes(status), `${id} has a known status`);
  }
  assert.deepEqual(missingHandTraces(c), [], 'every hand trace names a test that exists');
  assert.match(c.BASELINE.commit, /^[0-9a-f]{8}$/);
});

test('a hand trace must name a test file in a known place', () => {
  const c = { AREAS: [{ reqs: [{ id: 'X-01', tests: ['frontend src/Gone.test.tsx', 'here.real-http.test.ts', 'somewhere/else.ts'] }] }] };
  assert.ok(handTraceFile('frontend src/a/B.test.tsx').replace(/\\/g, '/').endsWith('apps/frontend/src/a/B.test.tsx'));
  assert.ok(handTraceFile('x.real-http.test.ts').replace(/\\/g, '/').endsWith('apps/backend/integration/x.real-http.test.ts'));
  assert.deepEqual(missingHandTraces(c, (p) => p.includes('here')), ['X-01: frontend src/Gone.test.tsx', 'X-01: somewhere/else.ts']);
  // Only a test, and only inside its folder: never a source file, never out of src/ or integration/.
  for (const t of [
    'frontend src/pages/IssueStock.tsx', 'frontend src/../vite.config.test.ts', 'frontend src/a/../../b.test.ts',
    'frontend src/./a.test.ts', 'frontend ../src/a.test.ts', '../x.real-http.test.ts', 'sub/x.real-http.test.ts',
    'x.real-http.ts', 'modules/identity/auth.routes.ts',
  ]) assert.equal(handTraceFile(t), null, t);
});

test('the trace on the real repository: every requirement traced, by each kind of evidence', async () => {
  const c = await import(pathToFileURL(resolve(here, '../../docs/quality-assurance/requirements/catalogue.mjs')).href);
  const { rows, routes } = trace(c);
  const row = (id) => rows.find((r) => r.id === id);
  assert.equal(rows.length, c.AREAS.flatMap((a) => a.reqs).length);
  assert.deepEqual(rows.filter((r) => r.level.startsWith('No automated test')).map((r) => r.id), [], 'none untraced');
  assert.ok(routes.length > 250, 'the route files are read');
  // A route called as 'METHOD', '/path' credits the requirement whose source the route file reaches.
  assert.ok(row('AUTH-01').it.includes('admin-writes.real-http.test.ts'));
  // A suite's own fetch to a literal path counts, with the method from its options.
  assert.ok(routes.find((r) => r.method === 'POST' && r.path === '/auth/login').tests.has('auth.real-http.test.ts'));
  assert.ok(row('AUTH-01').it.includes('auth.real-http.test.ts'));
  assert.ok(routes.find((r) => r.method === 'POST' && r.path === '/quality-records/:id/signed-copy').tests.size > 0);
  // A unit test that imports the source.
  assert.equal(row('MIG-05').level, 'Unit');
  assert.ok(row('MIG-05').unit.includes('modules/migration/vendor-list.test.ts'));
  // Hand traces, to an integration suite and to the frontend's tests.
  assert.equal(row('PO-02').level, 'Integration (real database), by hand');
  assert.ok(row('PO-02').it.includes('procurement.real-http.test.ts'));
  assert.equal(row('POR-01').level, 'Frontend (its page or library tests), by hand');
  assert.ok(row('POR-01').unit.includes('frontend: components/HandoverPanel.test.tsx'));
  // A test found from the source and named by hand too counts once.
  for (const r of rows) assert.equal(new Set(r.unit).size, r.unit.length, `${r.id} lists a unit test twice`);
  assert.equal(row('ISS-04').unit.filter((u) => u.endsWith('IssueApprovals.test.tsx')).length, 1);
});
