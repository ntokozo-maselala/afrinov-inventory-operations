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
});

describe('isPageRead', () => {
  it('is a GET answered with JSON', () => {
    expect(isPageRead('GET', '/api/v1/materials?limit=50', 'application/json; charset=utf-8')).toBe(true);
  });

  it.each([
    ['POST', '/api/v1/issues', 'application/json'],
    ['GET', '/api/v1/reports/stock.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['GET', '/health', 'application/json'],
    ['GET', '/health/ready', 'application/json'],
    ['GET', '/api/v1/health/ready?x=1', 'application/json'],
    ['GET', '/api/v1/materials', undefined],
  ])('is not %s %s (%s)', (method, url, type) => {
    expect(isPageRead(method, url, type)).toBe(false);
  });
});
