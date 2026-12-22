import { describe, expect, it } from 'vitest';
import { returnPath } from './returnPath';

describe('returnPath', () => {
  it('goes back to the page with its query and hash, so a link opens what it named', () => {
    expect(returnPath({ from: { pathname: '/quality/AFRI-1404', search: '?tab=records&record=r-1', hash: '#x' } })).toBe('/quality/AFRI-1404?tab=records&record=r-1#x');
    expect(returnPath({ from: { pathname: '/stock' } })).toBe('/stock');
  });

  it('has nowhere to go back to without a page, or from the sign-in page itself', () => {
    expect(returnPath(null)).toBeNull();
    expect(returnPath({})).toBeNull();
    expect(returnPath({ from: { pathname: '/login', search: '?a=1' } })).toBeNull();
  });
});
