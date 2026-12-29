// The flow test's paper (ADR-089): Afrinov's Water Flow Test Report Sheet, printed
// blank for the floor and, once entered, as each attempt was written up; and the
// Water Flow Test Certificate, one for the whole test, set as the COC and the
// Pressure Test Certificate are and signed by hand (AFRI-02A-1483-07-002).
import {
  CWIDTH, CX, FULL, H, INK, M, NAVY,
  certificateFeet, certificateFrame, certificateHead, certificateStatement, dayOf, draw, footers, logo, paperDate,
} from './forms-pdf.js';
import {
  CALIBRATED, FLOW_CHECKS, FLOW_INSTRUMENTS, FLOW_POINTS, FLOW_TEST_PROCEDURE, HOLD_MINUTES, REPEAT_TOLERANCE,
  deviationOf, figure, pointResult, pressureDropOf, targetFlow, type FlowSheet,
} from './flow-test.js';

const BLUE = '#1d4ed8';
const RED = '#b91c1c';

export interface FlowTestForm {
  number: string; projectNumber: string;
  /** True for the blank sheet taken to the floor: the readings, checks and signatures are left to write by hand. */
  blank: boolean;
  pages: Array<{
    sheet: FlowSheet;
    /** The attempt and how many there are; null for a sheet not submitted yet. */
    attempt: number | null; attempts: number;
    technician: string | null; testDate: string | null; verified: { by: string; at: string } | null;
  }>;
}

/**
 * The Water Flow Test Report Sheet, one page per item, laid out as Afrinov's: the equipment's details from its
 * datasheet, the instruments with their calibration, the readings at the four test points with the pressure drop
 * worked out, the hold, the final checks and the approval. A blank sheet prints the item, the datasheet figures already
 * known (kept for a retest) and the target flows; the rest is written by hand and its scan uploaded.
 */
export function printFlowTest(t: FlowTestForm): Promise<Buffer> {
  return draw((doc) => {
    const X = M;
    // Taller rows on the blank sheet, to write in by hand.
    const RH = t.blank ? 15.5 : 14;
    const filled = !t.blank;
    const cell = (x: number, y: number, w: number, h: number) => doc.lineWidth(0.6).rect(x, y, w, h).stroke(INK);
    const fit = (s: string, x: number, y: number, w: number, h: number, font: string, colour: string, size: number) => {
      doc.font(font).fillColor(colour);
      let pt = size;
      while (pt > 6 && doc.fontSize(pt).widthOfString(s) > w) pt -= 0.5;
      doc.fontSize(pt).text(s, x, y + (h - pt) / 2 - 0.5, { width: w, height: pt + 2, lineBreak: false, ellipsis: true });
    };
    t.pages.forEach((pg, page) => {
      const s = pg.sheet;
      if (page > 0) doc.addPage();
      // The heading: logo, title, and the line under it.
      cell(X, M, 120, 56); cell(X + 120, M, FULL - 120, 56);
      logo(doc, X + 36, M + 5, 46);
      doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text('WATER FLOW TEST REPORT SHEET', X + 130, M + 14, { width: FULL - 140, lineBreak: false });
      doc.font('Helvetica').fontSize(8).text(`Water-cooled equipment · ${FLOW_TEST_PROCEDURE}`, X + 130, M + 36, { width: FULL - 140, lineBreak: false });
      const right = [t.projectNumber, t.number, pg.attempt !== null && (pg.attempts > 1 || t.blank && pg.attempt > 1) ? `attempt ${pg.attempt}${pg.attempts > 1 ? ` of ${pg.attempts}` : ''}` : null].filter(Boolean).join(' · ');
      doc.font('Helvetica-Bold').fontSize(8.5).text(right, X + FULL - doc.widthOfString(right), M + 60, { lineBreak: false });
      let y = M + 74;
      const section = (title: string) => { doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(title, X, y, { lineBreak: false }); y += 12; };
      const value = (v: string, show: boolean, bad = false) => (show ? v : '') && { text: v, bad };
      /** A row of cells: a heading row in bold, else the values in blue (red where they fail). */
      const row = (widths: number[], cells: Array<string | { text: string; bad?: boolean; label?: boolean } | '' | null>, head = false, h = RH) => {
        let x = X;
        cells.forEach((c, i) => {
          const w = widths[i]!;
          cell(x, y, w, h);
          if (c) {
            if (typeof c === 'string') fit(c, x + 3, y, w - 6, h, head ? 'Helvetica-Bold' : 'Helvetica', INK, head ? 7.5 : 8);
            else fit(c.text, x + 3, y, w - 6, h, c.label ? 'Helvetica' : c.bad ? 'Helvetica-Bold' : 'Helvetica', c.label ? INK : c.bad ? RED : BLUE, 8);
          }
          x += w;
        });
        y += h;
      };

      // 1. The equipment's details: two pairs a row.
      section('1. EQUIPMENT DETAILS');
      const lw = 112;
      const vw = FULL / 2 - lw;
      const known = (v: string | undefined) => !!v?.trim();
      const unit = (v: string | undefined, u: string) => (known(v) ? `${v} ${u}` : '');
      const pairs: Array<[string, string, string, string]> = [
        ['Equipment Serial No.', s.serialNo, 'Description', s.description],
        ['Connection Size', s.connectionSize, 'Test Water Type', s.testWater],
        ['Rated Flow', unit(s.ratedFlow, 'L/min'), 'Flow Tolerance', known(s.flowTolerance) ? `± ${s.flowTolerance} %` : ''],
        ['Minimum Flow', unit(s.minimumFlow, 'L/min') || (filled ? 'N/A' : ''), 'Rated Heat Duty', unit(s.ratedHeatDuty, 'kW') || (filled ? 'N/A' : '')],
        ['Testing Pressure', unit(s.testingPressure, 'bar'), 'Operating Pressure', unit(s.operatingPressure, 'bar')],
        ['Max. Working Pressure', unit(s.maxWorkingPressure, 'bar'), 'Max. Pressure Drop', unit(s.maxPressureDrop, 'bar')],
        ['Test Location', s.testLocation, 'Test Date', filled && pg.testDate ? paperDate(pg.testDate) : ''],
      ];
      for (const [a, av, b, bv] of pairs) row([lw, vw, lw, vw], [{ text: a, label: true }, value(av, true), { text: b, label: true }, value(bv, true)]);
      y += 7;

      // 2. The instruments: those that measure with their calibration; the pump only supplies the water.
      section('2. TEST INSTRUMENTS');
      const iw = [120, 100, 80, 110, FULL - 410];
      row(iw, ['Instrument', 'ID / Serial No.', 'Range', 'Calibration Cert. No.', 'Calibration Due'], true);
      for (const [key, name] of FLOW_INSTRUMENTS) {
        const i = s.instruments[key];
        const calibrated = CALIBRATED.includes(key);
        const late = filled && calibrated && !!i?.dueDate && !!pg.testDate && i.dueDate < pg.testDate;
        row(iw, [
          { text: name, label: true }, value(i?.idNo ?? '', filled), value(i?.range ?? '', filled),
          calibrated ? value(i?.certNo ?? '', filled) : { text: 'N/A', label: true },
          calibrated ? value(i?.dueDate ? paperDate(i.dueDate) : '', filled, late) : { text: 'N/A', label: true },
        ]);
      }
      y += 7;

      // 3. The readings: the target flow is printed once the rated flow is known; the drop and deviation worked out.
      section('3. FLOW TEST RESULTS');
      const rw = [68, 50, 50, 50, 56, 60, 52, 46, FULL - 432];
      row(rw, ['Test Point', 'Inlet (bar)', 'Outlet (bar)', 'Drop (bar)', 'Target (L/min)', 'Measured (L/min)', 'Deviation %', 'Temp. °C', 'Result'], true);
      FLOW_POINTS.forEach((p, i) => {
        const r = s.readings[i];
        const target = targetFlow(s, i);
        const drop = pressureDropOf(s, i);
        const dev = deviationOf(s, i);
        const result = filled ? pointResult(s, i) : null;
        row(rw, [
          { text: p.label, label: true }, value(r?.inletPressure ?? '', filled), value(r?.outletPressure ?? '', filled),
          value(drop === null ? '' : figure(drop), filled), target === null ? '' : { text: figure(target), label: true },
          value(r?.measuredFlow ?? '', filled), value(dev === null ? '' : `${dev > 0 ? '+' : ''}${figure(dev)}`, filled), value(r?.waterTemp ?? '', filled),
          value(result ?? '', filled, result === 'FAIL'),
        ]);
      });
      y += 3;
      const held = filled && s.hold.minutes ? `${s.hold.minutes} min${s.hold.start ? `, ${s.hold.start}` : ''}${s.hold.end ? ` to ${s.hold.end}` : ''}` : '';
      doc.font('Helvetica').fontSize(8).fillColor(INK).text(`Rated flow held (at least ${HOLD_MINUTES} min, start and end time): `, X, y + 2, { continued: true, lineBreak: false });
      doc.fillColor(held ? BLUE : INK).text(held || '______ min, from ______ to ______', { lineBreak: false });
      y += 13;
      doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(`Point 4 repeats point 3 after the hold and must be within ${REPEAT_TOLERANCE} % of it. The drop is inlet less outlet pressure.`, X, y, { lineBreak: false });
      y += 15;

      // 4. The final checks.
      section('4. FINAL TEST INSPECTION');
      const fw = [250, 70, FULL - 320];
      row(fw, ['Final Check', 'YES / NO', 'Remarks'], true);
      for (const [key, text] of FLOW_CHECKS) {
        const c = s.checks[key];
        const ok = c?.ok === true ? 'YES' : c?.ok === false ? 'NO' : '';
        row(fw, [{ text, label: true }, value(ok, filled, c?.ok === false), value(c ? c.remarks || (c.ok !== null ? 'N/A' : '') : '', filled)]);
      }
      if (filled && s.result) {
        y += 4;
        const ok = s.result === 'PASS';
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(ok ? '#15803d' : RED).text(`Result: ${ok ? 'PASS' : `FAIL${s.ncrRef ? ` · ${s.ncrRef}` : ''}`}`, X, y, { lineBreak: false });
        if (!ok && s.failures?.length) { y += 12; doc.font('Helvetica').fontSize(7.5).text(s.failures.join('; '), X, y, { width: FULL, height: 18, ellipsis: true }); }
        doc.fillColor(INK);
        y += 12;
      }
      y += 7;

      // 5. The approval, signed in ink on the floor; the scan is what is kept.
      section('5. TEST APPROVAL');
      const aw = [170, 130, 110, FULL - 410];
      row(aw, ['', 'Name', 'Signature', 'Date'], true);
      const tester = filled ? pg.technician ?? '' : '';
      row(aw, [{ text: 'Prepared by (Tester)', label: true }, value(tester, filled), '', value(filled && pg.testDate ? paperDate(pg.testDate) : '', filled)], false, 20);
      row(aw, [{ text: 'Witnessed by (Client / 3rd party)', label: true }, '', '', ''], false, 20);
      row(aw, [{ text: 'Approved by (QA / QC)', label: true }, value(pg.verified?.by ?? '', filled), value(pg.verified ? 'Signed off in system' : '', filled), value(pg.verified ? dayOf(pg.verified.at) : '', filled)], false, 20);
      if (t.blank) doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text('Write every reading in ink. Upload the scan of this sheet to the test in Afrinov OMS.', X, y + 5, { width: FULL, lineBreak: false });
    });
    footers(doc, (i) => {
      const pg = t.pages[i];
      return `${t.number} · ${pg?.sheet.serialNo ?? ''}${t.blank ? ' · to be written up by hand' : pg?.attempt && pg.attempts > 1 ? ` · attempt ${pg.attempt}` : ''}`;
    });
  }, `${t.number} ${t.blank ? 'Flow Test Sheet' : 'Flow Test Report'}`);
}

/** An item on the Water Flow Test Certificate: what was specified for it and what it measured at rated flow. */
export interface FlowCertifiedItem {
  serialNo: string; description: string;
  ratedFlow: string; flowTolerance: string;
  /** At test point 3, rated flow. */
  measuredFlow: string; deviation: number | null; pressureDrop: number | null; maxPressureDrop: string;
  maxPressure: number | null; maxWorkingPressure: string; testWater: string;
  testDate: string | null;
  /** The attempt it passed in; null for none kept. */
  attempt: number | null;
}

export interface FlowCertificateForm {
  certificateNumber: string; issuedAt: string;
  testNumber: string; requestNumber: string | null;
  project: { number: string; name: string | null; client: string | null };
  orderNumber: string | null; item: string | null; drawingNumber: string | null;
  items: FlowCertifiedItem[];
  attempts: number;
}

/** Where the certificate's signature blocks start: fixed, so it is signed in the same place on every certificate. */
export const FTC_SIGN_Y = 668;

/**
 * The Water Flow Test Certificate (ADR-089): one for the whole test, set as the COC and the Pressure Test Certificate
 * are. Its number, the report sheet and procedure it refers to, the job, each item's result against what was
 * specified, the template's statement, and three blocks signed by hand: tested by, witnessed by the client or a third
 * party, and approved by Quality. Its signed scan is what goes in the data pack, the sheets behind it.
 */
export function printFlowCertificate(c: FlowCertificateForm): Promise<Buffer> {
  return draw((doc) => {
    const X = CX;
    const WIDTH = CWIDTH;
    const unframe = certificateFrame(doc);
    certificateHead(doc, c.certificateNumber, dayOf(c.issuedAt), 'WATER FLOW TEST CERTIFICATE');

    const days = [...new Set(c.items.map((i) => i.testDate).filter((d): d is string => !!d))].sort();
    const waters = [...new Set(c.items.map((i) => i.testWater.trim()).filter(Boolean))];
    const rows: Array<[string, string]> = [
      ['Certificate No.', c.certificateNumber],
      ['Test Report Sheet Ref.', c.requestNumber ? `${c.testNumber}, from ${c.requestNumber}` : c.testNumber],
      ['Test Procedure Ref.', FLOW_TEST_PROCEDURE],
      ['Project', c.project.number],
      ['Client', c.project.client ?? ''],
      ['PO No.', c.orderNumber ?? ''],
      ['Equipment Description', (c.item ?? c.project.name ?? '').toUpperCase()],
      ...(c.drawingNumber ? [['Drawing Number', c.drawingNumber] as [string, string]] : []),
      ['Test Date', days.map(paperDate).join(', ')],
      ['Test Water Type', waters.join(', ')],
    ];
    const LW = 150;
    const VW = WIDTH - LW;
    let y = 214;
    const top = y;
    for (const [label, value] of rows) {
      doc.font('Helvetica').fontSize(10);
      const h = doc.heightOfString(value || ' ', { width: VW - 20 }) + 8;
      doc.rect(X, y, LW, h).fill('#f1f5f9');
      doc.lineWidth(0.5).moveTo(X, y + h).lineTo(X + WIDTH, y + h).stroke('#cbd5e1');
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#334155').text(label, X + 10, y + 5, { width: LW - 20, lineBreak: false });
      doc.font('Helvetica').fontSize(10).fillColor(INK).text(value, X + LW + 10, y + 4, { width: VW - 20 });
      y += h;
    }
    doc.lineWidth(0.5).moveTo(X + LW, top).lineTo(X + LW, y).stroke('#cbd5e1');
    doc.lineWidth(0.9).rect(X, top, WIDTH, y - top).stroke(NAVY);

    // The result summary: each item at rated flow, measured against what was specified.
    y += 12;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('TEST RESULT SUMMARY', X, y, { characterSpacing: 1.1, lineBreak: false });
    y += 12;
    const retested = c.attempts > 1;
    const cols: Array<[string, number]> = [['Serial No.', 62], ['Description', 76], ['Rated flow\n(L/min)', 48], ['At 100 %\n(L/min)', 48], ['Deviation\n(%)', 46], ['Pressure\ndrop (bar)', 52], ['Max.\npressure (bar)', 56], ['Leakage', 42], ['Result', WIDTH - 430]];
    const header = () => {
      let x = X;
      doc.rect(X, y, WIDTH, 25).fill(NAVY);
      for (const [h, w] of cols) { doc.font('Helvetica-Bold').fontSize(7).fillColor('#ffffff').text(h, x + 4, y + 4, { width: w - 8, height: 20 }); x += w; }
      y += 25;
    };
    header();
    const n = (v: number | null) => (v === null ? '' : figure(v));
    for (const [i, it] of c.items.entries()) {
      const cells = [
        it.serialNo, it.description, it.ratedFlow, it.measuredFlow,
        `${it.deviation !== null && it.deviation > 0 ? '+' : ''}${n(it.deviation)}\n(± ${it.flowTolerance})`,
        `${n(it.pressureDrop)}\n(max ${it.maxPressureDrop})`,
        `${n(it.maxPressure)}\n(MWP ${it.maxWorkingPressure})`,
        'None',
        ['PASS', retested && it.attempt ? `attempt ${it.attempt}` : null].filter(Boolean).join('\n'),
      ];
      doc.font('Helvetica').fontSize(8.5);
      const h = Math.max(...cells.map((t, j) => doc.heightOfString(t || ' ', { width: cols[j]![1] - 8 }))) + 6;
      if (y + h > H - 100) { doc.addPage(); y = 70; header(); }
      if (i % 2 === 1) doc.rect(X, y, WIDTH, h).fill('#f8fafc');
      let x = X;
      cells.forEach((t, j) => {
        const last = j === cells.length - 1;
        doc.font(last ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(last ? '#15803d' : INK).text(t, x + 4, y + 3, { width: cols[j]![1] - 8 });
        x += cols[j]![1];
      });
      doc.lineWidth(0.5).moveTo(X, y + h).lineTo(X + WIDTH, y + h).stroke('#cbd5e1');
      y += h;
    }
    doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text('In brackets, as specified: the flow tolerance, the maximum pressure drop and the maximum working pressure (MWP). No leakage permitted.', X, y + 4, { width: WIDTH, lineBreak: false });
    y += 14;

    // The template's statement.
    const many = c.items.length > 1;
    y = certificateStatement(doc,
      `This is to certify that the water-cooled equipment described above has been flow tested in accordance with the approved Afrinov Test Procedure referenced above, using calibrated instruments. The results are recorded in the referenced Test Report ${c.attempts > 1 || many ? 'Sheets' : 'Sheet'} and the equipment has been assessed against the specified acceptance criteria.`,
      y + 10);

    // Three blocks signed by hand, always in the same place at the foot; on a page of their own if the text reaches it.
    if (y + 10 > FTC_SIGN_Y) {
      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(`${c.certificateNumber} Water Flow Test Certificate (continued)`, X, 70, { width: WIDTH });
    }
    const sy = FTC_SIGN_Y;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('CERTIFICATE APPROVAL', X, sy, { width: WIDTH, characterSpacing: 1.1 });
    const gap = 18;
    const colW = (WIDTH - 2 * gap) / 3;
    const signer = (x: number, title: string, role: string) => {
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(title, x, sy + 13, { width: colW, lineBreak: false });
      doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(role, x, sy + 25, { width: colW, lineBreak: false });
      ['Name', 'Signature', 'Date'].forEach((label, k) => {
        const ly = sy + 48 + k * 19;
        doc.font('Helvetica').fontSize(8).fillColor('#475569').text(label, x, ly - 9, { width: 44, lineBreak: false });
        doc.lineWidth(0.8).moveTo(x + 46, ly).lineTo(x + colW, ly).stroke(INK);
      });
    };
    signer(X, 'Tested by', 'Afrinov (Pty) Ltd');
    signer(X + colW + gap, 'Witnessed by', 'Client / 3rd party');
    signer(X + 2 * (colW + gap), 'Approved by', 'QA / QC');

    unframe();
    certificateFeet(doc, c.certificateNumber, 'Water Flow Test Certificate');
  }, `${c.certificateNumber} Water Flow Test Certificate`);
}
