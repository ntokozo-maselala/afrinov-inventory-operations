// The requirements catalogue and its traceability matrix (QA-07).
//
// The catalogue is data, kept under document control beside the QA reports:
// docs/quality-assurance/requirements/catalogue.mjs. This tool writes, from it,
//
//   docs/quality-assurance/REQUIREMENTS_CATALOGUE.md   every requirement, readable
//   docs/quality-assurance/REQUIREMENTS_MATRIX.md      each one traced to its tests
//
// Usage (from afrinov-platform/):
//   npm run docs:requirements          write both (then `npm run docs:stamp`)
//   npm run docs:requirements:check    fail if the catalogue document doesn't match
//                                      its data, or the matrix lists other requirements
//
// The matrix depends on every test, so it is rebuilt when the catalogue changes
// and at each release, not checked against the tests on every change. Node
// built-ins only, like the document-control tool, so CI needs no install.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename, dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const QA = join(ROOT, 'docs/quality-assurance');
const CATALOGUE = join(QA, 'requirements/catalogue.mjs');
const CATALOGUE_DOC = join(QA, 'REQUIREMENTS_CATALOGUE.md');
const MATRIX_DOC = join(QA, 'REQUIREMENTS_MATRIX.md');
const BACKEND = join(ROOT, 'afrinov-platform/apps/backend');
const FRONTEND = join(ROOT, 'afrinov-platform/apps/frontend/src');

/**
 * A frontend source named in the catalogue ('frontend pages/X.tsx'), and the test files beside it. Written
 * 'frontend pages/X.tsx (only the tests named)', it takes only those of its tests the requirement names by hand
 * (`tests`), so a page's other tests don't count for a rule they don't test.
 */
function frontendTests(source, named = new Set(), handNamed = []) {
  const m = source.match(/^frontend (\S+?)\.(tsx?)\b/);
  if (!m) return [];
  const base = join(FRONTEND, m[1]);
  const dir = dirname(base);
  if (!existsSync(dir)) return [];
  const stem = basename(base);
  const files = readdirSync(dir);
  // A page the catalogue names on its own, with a longer name that also starts this test's, owns the test:
  // StockStatusFindings.test.tsx is StockStatus.tsx's, not Stock.tsx's. A part of the page that isn't named
  // (DashboardCharts.tsx), or a test with no source of its name (StockSections.test.tsx), stays with the page.
  const rel = posix(relative(FRONTEND, dir));
  const longer = files.filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => f.replace(/\.tsx?$/, ''))
    .filter((s) => s.length > stem.length && s.startsWith(stem) && named.has(`${rel}/${s}`));
  const only = /\(only the tests named\)/.test(source);
  return files.filter((f) => f.startsWith(stem) && /\.test\.tsx?$/.test(f) && !longer.some((s) => f.startsWith(s)))
    .map((f) => posix(relative(FRONTEND, join(dir, f))))
    .filter((f) => !only || handNamed.includes(f));
}

// The header docs:stamp writes; kept as it is, the body below it rewritten.
const HEADER = /^<!-- afrinov:document-control[^\n]*-->[\s\S]*?<!-- \/afrinov:document-control (.*?) -->[ \t]*(?:\r?\n)*/;

const posix = (p) => p.replace(/\\/g, '/');
// Backslashes first, so text holding \| can't undo the escape of its pipe.
const cell = (text) => String(text).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
/** A requirement's name in the matrix, with its status unless it is built. */
const labelOf = (r) => `${cell(r.title)}${(r.status ?? 'built') !== 'built' ? ` (${r.status})` : ''}`;
const code = (s) => `\`${s.replace(/`/g, "'")}\``;

function bodyOf(file) {
  if (!existsSync(file)) return { header: '', body: '' };
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(HEADER);
  return m ? { header: m[0], body: text.slice(m[0].length) } : { header: '', body: text };
}

function write(file, body) {
  const { header } = bodyOf(file);
  writeFileSync(file, header + body);
}

function walk(dir, keep) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' || name === 'generated' ? [] : walk(p, keep);
    return keep(p) ? [p] : [];
  });
}

// ── The catalogue, readable ────────────────────────────────────────────────

export function renderCatalogue(c) {
  const out = [];
  const reqs = c.AREAS.reduce((n, a) => n + a.reqs.length, 0);
  const nfrs = c.NFR.reduce((n, g) => n + g.items.length, 0);
  out.push('# Requirements catalogue', '');
  out.push('**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** ' + `${code(c.BASELINE.commit)}, ${c.BASELINE.date}` + ' · **Edition:** 2', '');
  out.push(
    'Every requirement the system implements, read from the code: what it does, the',
    'rules it enforces and where it lives. ' + `${reqs} functional and ${nfrs} non-functional.`,
    'The [traceability matrix](REQUIREMENTS_MATRIX.md) traces each one to its tests.',
    '',
    '**This page is generated.** Change [`requirements/catalogue.mjs`](requirements/catalogue.mjs),',
    'then run `npm run docs:requirements` and `npm run docs:stamp` (from',
    '`afrinov-platform/`). `docs-ci.yml` fails if this page and the catalogue differ.',
    '',
    'Requirements read from code describe what the system does, not what the',
    'business asked for: where one agrees with an ADR or a process document, the',
    'business asked for it; the parallel run against the workbook is where the',
    'business confirms the rest ([traceability](REQUIREMENTS_TRACEABILITY.md#1-where-the-requirements-come-from)).',
    '',
    '## Context',
    '',
    '| | |',
    '|---|---|',
    ...c.CONTEXT.map(([k, v]) => `| ${cell(k)} | ${cell(v)} |`),
    '',
    '## Roles',
    '',
    '| Role | Name | What it does |',
    '|---|---|---|',
    ...c.ROLES.map(([id, name, what]) => `| ${code(id)} | ${cell(name)} | ${cell(what)} |`),
    '',
  );
  for (const area of c.AREAS) {
    out.push(`## ${area.code}: ${area.title}`, '', area.intro, '');
    for (const r of area.reqs) {
      out.push(`### ${r.id}: ${r.title}`, '');
      if (r.status && r.status !== 'built') out.push(`**Status:** ${r.status}`, '');
      out.push(r.text, '');
      if (r.note) out.push(`*Note:* ${r.note}`, '');
      for (const rule of r.rules ?? []) out.push(`- ${rule}`);
      if (r.rules?.length) out.push('');
      if (r.src?.length) out.push(`**Where:** ${r.src.map(code).join(', ')}`, '');
      if (r.tests?.length) out.push(`**Tested by** (traced by hand): ${r.tests.map(code).join(', ')}`, '');
    }
  }
  out.push('## Non-functional requirements', '');
  for (const group of c.NFR) {
    out.push(`### ${group.title}`, '', '| ID | Requirement | Where |', '|---|---|---|');
    for (const [id, text, where, status] of group.items) out.push(`| ${id} | ${cell(text)}${status && status !== 'built' ? ` (**${status}**)` : ''} | ${cell(where)} |`);
    out.push('');
  }
  if (c.LIFECYCLES?.length) {
    out.push('## Lifecycles', '', '| Record | States | Besides |', '|---|---|---|');
    for (const l of c.LIFECYCLES) out.push(`| ${cell(l.name)} | ${cell(l.states.join(' → '))} | ${cell(l.side ?? '')} |`);
    out.push('');
  }
  if (c.GAPS?.length) {
    out.push('## Recorded gaps', '', '| Severity | Gap | What it means | Requirements |', '|---|---|---|---|');
    for (const [sev, title, text, ids] of c.GAPS) out.push(`| ${sev} | ${cell(title)} | ${cell(text)} | ${cell(ids)} |`);
    out.push('');
  }
  return out.join('\n');
}

// ── The trace ──────────────────────────────────────────────────────────────

/** Every route in the route files: any receiver (app, files, …), literal or template paths. */
function routesOf(src) {
  const routes = [];
  for (const file of walk(join(src, 'modules'), (p) => p.endsWith('.routes.ts'))) {
    const text = readFileSync(file, 'utf8');
    const rel = posix(relative(src, file));
    for (const m of text.matchAll(/\b[a-z]\w*\.(get|post|put|patch|delete)(?:<[^>]*>)?\(\s*(['`])(\/[^'`]*)\2/g)) {
      const path = m[3].replace(/\$\{[^}]*\}/g, ':x');
      routes.push({ method: m[1].toUpperCase(), path, file: rel, rx: new RegExp('^' + path.replace(/:[A-Za-z]+/g, '[^/]+') + '$'), tests: new Set() });
    }
  }
  return routes;
}

export function trace(c) {
  const src = join(BACKEND, 'src');
  // The suites: helpers.ts is shared by them all, so it traces nothing on its own.
  const itFiles = walk(join(BACKEND, 'integration'), (p) => p.endsWith('.real-http.test.ts'));
  const unitFiles = walk(src, (p) => p.endsWith('.test.ts'));
  const routes = routesOf(src);
  const callRe = /['"`](GET|POST|PUT|PATCH|DELETE)['"`]\s*,\s*(?:'(\/[^']*)'|"(\/[^"]*)"|`(\/(?:[^`$]|\$\{[^}]*\}|\$(?!\{))*)`)/g;
  const itText = new Map(itFiles.map((f) => [basename(f), readFileSync(f, 'utf8')]));
  // What a suite says it tests: its header (the comment above its imports) and its describe and it titles. An ADR
  // a suite only mentions in passing (a rollback re-run, a comment beside one check) is no test of that ADR.
  const itClaims = new Map([...itText].map(([n, t]) => {
    const header = t.slice(0, Math.max(0, t.search(/^import /m)));
    const titles = [...t.matchAll(/\b(?:describe|it)(?:\.each\([^)]*\))?\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);
    return [n, [header, ...titles].join('\n')];
  }));
  // A suite's own `fetch` to a literal /api/v1 path (uploads, downloads, the sign-in
  // tests); its method is the `method:` in the same call's options, else GET.
  const fetchRe = /fetch\(\s*(?:url\(\w+,\s*'\/api\/v1(\/[^']*)'\)|`http:\/\/127\.0\.0\.1:\$\{[^}]*\}\/api\/v1(\/(?:[^`$]|\$\{[^}]*\}|\$(?!\{))*)`)/g;
  const credit = (name, method, raw) => {
    const path = raw.split('?')[0].replace(/\$\{[^}]*\}/g, 'X');
    for (const r of routes) if (r.method === method && r.rx.test(path)) r.tests.add(name);
  };
  for (const [name, text] of itText) {
    for (const m of text.matchAll(callRe)) credit(name, m[1], m[2] ?? m[3] ?? m[4]);
    for (const m of text.matchAll(fetchRe)) {
      const options = text.slice(m.index + m[0].length).split(/fetch\(|\n\s*\}\)/)[0].slice(0, 400);
      credit(name, options.match(/method:\s*['"`](GET|POST|PUT|PATCH|DELETE)['"`]/)?.[1] ?? 'GET', m[1] ?? m[2]);
    }
  }
  const importsOf = (f) => [...readFileSync(f, 'utf8').matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)]
    .map((m) => posix(join(dirname(f), m[1]).replace(/\.js$/, '.ts')));
  const unitBySrc = new Map();
  for (const f of unitFiles) for (const imp of importsOf(f)) unitBySrc.set(imp, new Set([...(unitBySrc.get(imp) ?? []), posix(relative(src, f))]));
  const itBySrc = new Map();
  for (const f of itFiles) for (const imp of importsOf(f)) itBySrc.set(imp, new Set([...(itBySrc.get(imp) ?? []), basename(f)]));
  // What each route file reaches through its imports, directly or through the services it calls:
  // a source is credited with the routes whose file reaches it, and no others.
  const importCache = new Map();
  const importsOfFile = (file) => {
    if (!importCache.has(file)) importCache.set(file, existsSync(file) ? importsOf(file) : []);
    return importCache.get(file);
  };
  const reachable = (start) => {
    const seen = new Set();
    const queue = [start];
    while (queue.length) {
      const file = queue.pop();
      for (const next of importsOfFile(file)) if (!seen.has(next) && next.startsWith(posix(src))) { seen.add(next); queue.push(next); }
    }
    return seen;
  };
  const routeFileImports = new Map([...new Set(routes.map((r) => r.file))].map((file) => [file, reachable(posix(join(src, file)))]));

  // Every frontend source the catalogue names, as 'pages/StockStatus': each owns the tests that start with its name.
  const namedFrontend = new Set(c.AREAS.flatMap((a) => a.reqs).flatMap((r) => r.src ?? [])
    .map((s) => s.match(/^frontend (\S+?)\.tsx?\b/)?.[1]).filter(Boolean));
  const rows = [];
  for (const area of c.AREAS) for (const q of area.reqs) {
    const backendSrc = (q.src ?? []).filter((s) => !s.startsWith('frontend') && !s.includes('pages/') && /\.ts\b/.test(s))
      .map((s) => posix(join(src, s.split(/[:( ]/)[0])));
    const unit = new Set();
    const it = new Set();
    for (const s of backendSrc) {
      (unitBySrc.get(s) ?? []).forEach((t) => unit.add(t));
      (itBySrc.get(s) ?? []).forEach((t) => it.add(t));
      const rel = posix(relative(src, s));
      for (const r of routes) if (r.file === rel || routeFileImports.get(r.file)?.has(s)) r.tests.forEach((t) => it.add(t));
    }
    for (const s of q.src ?? []) {
      const route = s.match(/^(GET|POST|PUT|PATCH|DELETE) (\/\S+)/);
      if (route) for (const r of routes) if (r.method === route[1] && r.rx.test(route[2].replace(/:[A-Za-z]+/g, 'X'))) r.tests.forEach((t) => it.add(t));
      const adr = s.match(/ADR-\d{3}/);
      if (adr) for (const [n, t] of itClaims) if (new RegExp(`\\b${adr[0]}\\b`).test(t)) it.add(n);
      const sym = s.match(/\(([A-Za-z]\w+)/) ?? s.match(/([a-z]+(?:-[a-z]+)+)\.ts/);
      if (sym) for (const [n, t] of itText) if (t.includes(sym[1])) it.add(n);
    }
    // Traced by hand, in the catalogue, where the automatic trace finds nothing.
    const byHand = q.tests ?? [];
    for (const t of byHand) if (t.endsWith('.real-http.test.ts')) it.add(t);
    const frontend = (q.src ?? []).some((s) => s.startsWith('frontend') || s.includes('pages/')) || byHand.some((t) => t.startsWith('frontend'));
    const handFrontend = byHand.filter((t) => t.startsWith('frontend')).map((t) => t.replace(/^frontend (?:src\/)?/, ''));
    const feTests = (q.src ?? []).flatMap((s) => frontendTests(s, namedFrontend, handFrontend)).map((t) => `frontend: ${t}`);
    const level = q.status === 'gap' ? 'Not implemented'
      : it.size ? 'Integration (real database)'
        : unit.size ? 'Unit'
          : frontend && backendSrc.length === 0 && (feTests.length || byHand.some((t) => t.startsWith('frontend'))) ? 'Frontend (its page or library tests)'
            : 'No automated test traced';
    // Written as the source trace writes them (relative to the frontend's src), so a
    // test found both ways counts once.
    const handUnit = byHand.filter((t) => !t.endsWith('.real-http.test.ts')).map((t) => t.replace(/^frontend (?:src\/)?/, 'frontend: '));
    rows.push({ id: q.id, title: q.title, status: q.status ?? 'built', level: byHand.length ? `${level}, by hand` : level, it: [...it].sort(), unit: [...new Set([...unit, ...feTests, ...handUnit])].sort() });
  }
  return { rows, routes };
}

export function renderMatrix(c, { rows, routes }) {
  const counts = new Map();
  for (const r of rows) counts.set(r.level, (counts.get(r.level) ?? 0) + 1);
  const called = routes.filter((r) => r.tests.size).length;
  const suite = (n) => n.replace(/\.real-http\.test\.ts$/, '').replace(/\.ts$/, '');
  const out = [
    '# Requirements traceability matrix', '',
    '**Status:** DRAFT · **Owner:** Product/Engineering · **Catalogue baseline:** ' + `${code(c.BASELINE.commit)}, ${c.BASELINE.date}` + ' · **Edition:** 1', '',
    'Each functional requirement of the [catalogue](REQUIREMENTS_CATALOGUE.md), traced to',
    'the tests that reach its code:', '',
    '- **Integration:** a suite calls a route whose route file is, or reaches through its',
    '  imports, one of the requirement\'s source files; or imports one of them; or names',
    '  its ADR or its function.',
    '- **Unit:** a unit test imports one of its source files.',
    '- **Frontend:** its page or library has a test file beside it.',
    '- **By hand:** where none of these finds a test, the catalogue names it (`tests`).', '',
    'A trace shows a test reaches the code, not that it asserts every rule: see',
    '[Requirements traceability](REQUIREMENTS_TRACEABILITY.md#2-how-each-requirement-was-traced)',
    'for how far to trust one.',
    'Non-functional requirements are checked by the experiments in the',
    '[test execution report](TEST_EXECUTION_REPORT.md), not traced here.',
    '',
    '**This page is generated** from the catalogue and the tests by',
    '`npm run docs:requirements` (from `afrinov-platform/`). Rebuild it when the',
    'catalogue changes and at each release.',
    '',
    '## Summary', '',
    '| Trace | Requirements |', '|---|---:|',
    ...[...counts].sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`),
    `| **Total** | **${rows.length}** |`, '',
    `Route registrations found in the route files: ${routes.length} (one registered in a loop, as the job card and timesheet decisions are, counts once); called from an integration test, as \`'METHOD', '/path'\` or a \`fetch\` to a literal path: ${called}.`,
    'A call built from a variable path isn\'t seen, so the true figure is at least this.', '',
    '## By requirement', '',
    '| ID | Requirement | Trace | Integration suites | Unit tests |', '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${labelOf(r)} | ${r.level} | ${r.it.map(suite).join(', ') || '—'} | ${r.unit.length ? `${r.unit.length}: ${r.unit.slice(0, 3).map((u) => basename(u)).join(', ')}${r.unit.length > 3 ? ', …' : ''}` : '—'} |`),
    '',
  ];
  return out.join('\n');
}

/**
 * The file a hand trace names: a `frontend src/….test.ts(x)` inside the
 * frontend's source, or a `*.real-http.test.ts` among the integration suites;
 * null for any other form, so a hand trace can only name a test.
 */
export function handTraceFile(t) {
  // Folders are plain names (no `.` or `..`), so the file stays inside src/.
  const fe = t.match(/^frontend src\/((?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.test\.tsx?)$/);
  if (fe) return join(FRONTEND, fe[1]);
  if (/^[\w-]+(?:\.[\w-]+)*\.real-http\.test\.ts$/.test(t)) return join(BACKEND, 'integration', t);
  return null;
}

/** Hand traces that name no file, or a file that isn't there. */
export function missingHandTraces(c, exists = existsSync) {
  return c.AREAS.flatMap((a) => a.reqs).flatMap((r) => (r.tests ?? [])
    .filter((t) => { const file = handTraceFile(t); return !file || !exists(file); })
    .map((t) => `${r.id}: ${t}`));
}

/** The rows of the matrix's "By requirement" table, every one, whatever its ID looks like. */
function matrixRows(matrixBody) {
  const table = matrixBody.split(/^## By requirement\s*$/m)[1] ?? '';
  return table.split(/\r?\n/)
    .filter((line) => line.startsWith('| ') && !line.startsWith('| ID |'))
    .map((line) => {
      const m = line.match(/^\| (.*?) \| (.*?) \| (.*?) \| /);
      return m ? { id: m[1], label: m[2], level: m[3] } : { id: line, label: '', level: '' };
    });
}

/**
 * What is out of step: the catalogue page against its data, and the matrix's
 * rows against the catalogue's requirements: each once, under its name and
 * status as the catalogue gives them, and none left untraced. (Which tests
 * each row names isn't checked: they change with the tests, and the matrix is
 * rebuilt at each release.)
 */
export function problemsOf(c, catalogueBody, matrixBody) {
  const problems = [];
  if (catalogueBody !== renderCatalogue(c)) problems.push('REQUIREMENTS_CATALOGUE.md doesn\'t match requirements/catalogue.mjs');
  const reqs = c.AREAS.flatMap((a) => a.reqs);
  const ids = reqs.map((r) => r.id);
  const rows = matrixRows(matrixBody);
  const untraced = rows.filter((r) => r.level.startsWith('No automated test')).map((r) => r.id);
  if (untraced.length) problems.push(`the matrix leaves ${untraced.join(', ')} untraced: name its test in the catalogue's \`tests\``);
  const listed = rows.map((r) => r.id);
  const missing = ids.filter((id) => !listed.includes(id));
  const extra = listed.filter((id) => !ids.includes(id));
  if (missing.length || extra.length) problems.push(`the matrix lists other requirements than the catalogue (missing ${missing.join(', ') || 'none'}; not in the catalogue ${extra.join(', ') || 'none'})`);
  const twice = [...new Set(listed.filter((id, i) => listed.indexOf(id) !== i))];
  if (twice.length) problems.push(`the matrix lists ${twice.join(', ')} more than once`);
  const renamed = reqs.filter((r) => rows.some((row) => row.id === r.id && row.label !== labelOf(r))).map((r) => r.id);
  if (renamed.length) problems.push(`the matrix gives ${renamed.join(', ')} another name or status than the catalogue`);
  return problems;
}

async function main() {
  const c = await import(pathToFileURL(CATALOGUE).href);
  const catalogue = renderCatalogue(c);
  if (process.argv.includes('--check')) {
    const problems = problemsOf(c, bodyOf(CATALOGUE_DOC).body, bodyOf(MATRIX_DOC).body);
    for (const t of missingHandTraces(c)) problems.push(`a hand trace names no test that exists (${t})`);
    const ids = c.AREAS.flatMap((a) => a.reqs.map((r) => r.id));
    if (problems.length) {
      for (const p of problems) console.error(`Requirements: ${p}.`);
      console.error('Run `npm run docs:requirements`, then `npm run docs:stamp`, and commit what they write.');
      process.exit(1);
    }
    console.log(`Requirements: the catalogue page matches its data, and the matrix lists its ${ids.length} requirements.`);
    return;
  }
  write(CATALOGUE_DOC, catalogue);
  const traced = trace(c);
  write(MATRIX_DOC, renderMatrix(c, traced));
  console.log(`Requirements: wrote the catalogue and the matrix (${traced.rows.length} requirements, ${traced.routes.length} routes).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
