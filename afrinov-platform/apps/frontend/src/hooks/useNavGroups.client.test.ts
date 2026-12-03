// ADR-060: a client's person signs column C of their projects' quality plans
// and sees nothing else, so the menu shows them Quality Control alone.
import { describe, it, expect, vi, afterEach } from 'vitest';

const signedIn = vi.hoisted(() => ({ roles: ['CLIENT'] as string[] }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: signedIn.roles } }) }));

const { useNavGroups } = await import('./useNavGroups');
const { landingPathFor } = await import('../api/landingPath');
const useLabels = () => useNavGroups().flatMap((g) => g.items.map((i) => i.label));

describe("a client's person's menu (ADR-060)", () => {
  afterEach(() => { signedIn.roles = ['CLIENT']; });

  it('shows Quality Control and nothing else, not even the Dashboard, Approvals or Settings', () => {
    expect(useLabels()).toEqual(['Quality Control']);
  });

  it('starts them on the quality plans, whatever the landing setting', () => {
    expect(landingPathFor('dashboard', ['CLIENT'])).toBe('/quality');
    expect(landingPathFor('by-role', ['CLIENT'])).toBe('/quality');
  });

  it('leaves everyone else as they were', () => {
    signedIn.roles = ['QUALITY_ENGINEER'];
    expect(useLabels()).toEqual(expect.arrayContaining(['Dashboard', 'Quality Control', 'Approvals', 'Settings']));
    expect(landingPathFor('by-role', ['QUALITY_ENGINEER'])).toBe('/');
  });
});
