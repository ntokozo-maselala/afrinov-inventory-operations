// The most an order line may receive (system audit A8; F06-1: a counted item's allowance is whole units).
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { mostReceivable } from './over-delivery.js';

const d = (v: number | string) => new Prisma.Decimal(v);

describe('mostReceivable', () => {
  it('adds the allowance to a measured item, to 4 places rounded down', () => {
    expect(mostReceivable(d(25), d(0.1)).toString()).toBe('27.5');
    expect(mostReceivable(d('0.3333'), d(0.1)).toString()).toBe('0.3666');
    expect(mostReceivable(d(25), d(0.1), 'MEASURED').toString()).toBe('27.5');
  });

  it('adds only whole units to a counted item', () => {
    expect(mostReceivable(d(4), d(0.1), 'COUNTED').toString()).toBe('4');
    expect(mostReceivable(d(100), d(0.1), 'COUNTED').toString()).toBe('110');
    expect(mostReceivable(d(15), d(0.1), 'COUNTED').toString()).toBe('16');
  });

  it('keeps an order raised in part-units before the rule finishable', () => {
    expect(mostReceivable(d('2.5'), d(0.1), 'COUNTED').toString()).toBe('2.5');
    expect(mostReceivable(d('12.5'), d(0.1), 'COUNTED').toString()).toBe('13.5');
  });

  it('adds nothing at 0%', () => {
    expect(mostReceivable(d(4), d(0), 'COUNTED').toString()).toBe('4');
    expect(mostReceivable(d('9.7'), d(0)).toString()).toBe('9.7');
  });
});
