import { describe, expect, it } from 'vitest';
import { createRequestStats, isPageRead } from './request-stats.js';

describe('request stats', () => {
  it('counts a window and starts a new one when taken', () => {
    const s = createRequestStats();
    for (let i = 1; i <= 20; i += 1) s.record(200, i * 10, true);
    s.record(500, 5, false);
    s.record(503, 5, true);
    s.record(404, 9_999, true);
    s.stockFloorRefused();
    expect(s.take()).toEqual({ requests: 23, serverErrors: 2, reads: 20, readP95Ms: 190, stockFloorRefusals: 1 });
    expect(s.take()).toEqual({ requests: 0, serverErrors: 0, reads: 0, readP95Ms: 0, stockFloorRefusals: 0 });
  });

  it('times only reads that succeeded', () => {
    const s = createRequestStats();
    s.record(200, 50, true);
    s.record(422, 5_000, true);
    s.record(201, 7_000, false);
    expect(s.take()).toMatchObject({ reads: 1, readP95Ms: 50 });
  });

  it('keeps a fair sample past the cap, so early slow reads still count', () => {
    // A seeded generator (mulberry32), so the test gives the same answer every run.
    let t = 42;
    const random = () => {
      t = (t + 0x6d2b79f5) | 0;
      let x = Math.imul(t ^ (t >>> 15), 1 | t);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
    };
    const s = createRequestStats(random);
    // 8% of the window's reads are slow, all of them first. A fair sample keeps
    // about 8% slow, so the 95th percentile is slow; replacing a random kept
    // read each time past the cap would leave about 3% and call it fast.
    for (let i = 0; i < 4_800; i += 1) s.record(200, 1_000, true);
    for (let i = 0; i < 55_200; i += 1) s.record(200, 10, true);
    expect(s.take()).toMatchObject({ reads: 60_000, readP95Ms: 1_000 });
  });
});

describe('isPageRead', () => {
  it('is a GET answered with JSON', () => {
    expect(isPageRead('GET', '/api/v1/materials?limit=50', 'application/json; charset=utf-8')).toBe(true);
  });

  it.each([
    ['POST', '/api/v1/issues', 'application/json'],
    ['GET', '/api/v1/reports/stock.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['GET', '/', 'application/json'],
    ['GET', '/health', 'application/json'],
    ['GET', '/health/ready', 'application/json'],
    ['GET', '/api/v1/health/ready?x=1', 'application/json'],
    ['GET', '/api/v1/materials', undefined],
  ])('is not %s %s (%s)', (method, url, type) => {
    expect(isPageRead(method, url, type)).toBe(false);
  });
});
