// Shared by the business-workflow specs (QA-06): each sets up what it needs
// through the API, does the work a person does through the screens, and then
// reads back through the API that the server stored what the screen sent.
//
// Every record a spec makes carries its own run id, so specs running side by
// side, or again on the same database, never meet each other's data. Each
// person is an account of their own: signing out ends every sign-in of that
// person, so no spec signs in a person another spec uses.
import { expect, request, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { API_BASE } from './origin.js';

export const ADMIN_EMAIL = 'admin@afrinov.local';

export function testAdminPassword(): string {
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password?.trim()) throw new Error('SEED_ADMIN_PASSWORD is required and must match the isolated test database seed.');
  return password;
}

/** A short id for one run of one spec. */
export const runId = (): string => randomBytes(4).toString('hex');

export interface Answer<T> { status: number; body: T }
/** A call as one person; `headers` for an upload (a Buffer body, sent as it is). */
export type Api = <T = unknown>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Answer<T>>;

/** Calls the API as one signed-in person. */
export async function apiAs(email: string, password: string): Promise<{ api: Api; dispose: () => Promise<void> }> {
  const ctx: APIRequestContext = await request.newContext();
  const signedIn = await ctx.post(`${API_BASE}/auth/login`, { data: { email, password } });
  expect(signedIn.status(), `signing in ${email}`).toBe(200);
  const token = (await signedIn.json()).token as string;
  const api: Api = async <T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await ctx.fetch(`${API_BASE}${path}`, { method, headers: { ...headers, authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { data: body }) });
    const text = await res.text();
    return { status: res.status(), body: (text ? JSON.parse(text) : null) as T };
  };
  return { api, dispose: () => ctx.dispose() };
}

export const adminApi = () => apiAs(ADMIN_EMAIL, testAdminPassword());

/** Fails with the answer's body, so a set-up step that went wrong says why. */
export function ok<T>(res: Answer<T>, status: number, what: string): T {
  expect(res.status, `${what}: ${JSON.stringify(res.body)}`).toBe(status);
  return res.body;
}

export interface Person { id: string; email: string; password: string; name: string }

/** An account with these roles, made for the run. */
export async function person(admin: Api, run: string, label: string, roleNames: string[], extra: Record<string, unknown> = {}): Promise<Person> {
  const email = `e2e-${label.toLowerCase()}-${run}@example.test`;
  const password = `E2e-${run}-${label}-${randomBytes(6).toString('base64url')}`;
  const name = `E2E ${label} ${run}`;
  const made = ok(await admin<{ id: string }>('POST', '/users', { email, name, password, roleNames, mustChangePassword: false, ...extra }), 201, `making ${label}`);
  return { id: made.id, email, password, name };
}

/** A browser of their own, signed in through the sign-in page. */
export async function browserAs(browser: Browser, who: Person): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login', { timeout: 60_000 });
  await page.locator('#login-email').fill(who.email);
  await page.locator('#login-password').fill(who.password);
  await page.getByRole('button', { name: /sign in$/i }).click();
  await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible({ timeout: 30_000 });
  return { page, context };
}

/** A stock line as `/reports/current-stock` gives it. */
export interface StockRow { materialId: string; locationId: string; heldForProject: string | null; quantity: string }

/** What the server holds of one item at one location, Stores stock unless a project is given. */
export async function onHand(api: Api, materialId: string, locationId: string, heldForProject: string | null = null): Promise<number> {
  const rows = ok(await api<StockRow[]>('GET', '/reports/current-stock'), 200, 'reading stock');
  const row = rows.find((r) => r.materialId === materialId && r.locationId === locationId && (r.heldForProject || null) === heldForProject);
  return row ? Number(row.quantity) : 0;
}

/** Picks an option in a SearchSelect by typing part of its label. */
export async function search(page: Page, box: Locator, text: string): Promise<void> {
  await box.click();
  await box.fill(text);
  await page.getByRole('option', { name: new RegExp(text) }).first().click();
}
