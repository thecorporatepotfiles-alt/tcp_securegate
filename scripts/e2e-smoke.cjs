/**
 * Browser smoke test for TCP SecureGate.
 *
 *   npm run build && npm run e2e
 *
 * Starts the built server on a throw-away demo database, then with Chromium:
 *  - signs in through the demo role selector,
 *  - opens every major screen at desktop (1440), tablet (820) and mobile (390) widths,
 *    failing on page errors, console errors or horizontal overflow,
 *  - checks that the old paths (/personnel, /contractors, /temporary-access) redirect to the new ones,
 *  - signs in as a resident host, who must land on My home and see only their own unit's screens,
 *  - clicks through the gate flow: simulated QR scan → verify → record entry,
 *  - reloads to confirm database-backed changes persist.
 * Screenshots are written to ./screenshots (git-ignored).
 *
 * Requires Playwright with Chromium (`npm i -D playwright && npx playwright install chromium`
 * if it is not already available globally).
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const PORT = Number(process.env.E2E_PORT ?? 3911);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.resolve('screenshots');
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'mobile', width: 390, height: 844 },
];
const ADMIN_PAGES = [
  '/dashboard', '/presence', '/register', '/waiting-list', '/visitors', '/visitors/new', '/approvals', '/units', '/units/new', '/people', '/people/new',
  '/credentials', '/staff', '/staff/new', '/temporary-passes', '/temporary-passes/new', '/vehicles', '/vehicles/new', '/deliveries', '/deliveries/new',
  '/alerts', '/manual-reviews', '/exceptions', '/exceptions/new',
  '/handover', '/reports', '/reports/daily-movement', '/audit', '/notifications', '/account',
  '/admin/users', '/admin/roles', '/admin/locations', '/admin/settings', '/admin/system',
];

// [API list, client route, suffix]. A list the server does not offer (e.g. /units on an older server) is skipped.
const DETAIL_SOURCES = [
  ['/units?pageSize=1', '/units'],
  ['/personnel?pageSize=1', '/people'],
  ['/credentials?pageSize=1', '/credentials'],
  ['/visits?pageSize=1&status=APPROVED', '/visitors'],
  ['/contractors?pageSize=1', '/staff'],
  ['/temporary-access?pageSize=1', '/temporary-passes'],
  ['/vehicles?pageSize=1', '/vehicles'],
  ['/deliveries?pageSize=1', '/deliveries'],
  ['/alerts?pageSize=1', '/alerts'],
  ['/exceptions?pageSize=1', '/exceptions'],
  ['/events?pageSize=1', '/events'],
  ['/personnel?pageSize=1', '/people', '/edit'],
];

// Old paths keep working (bookmarks, server-generated links): [old, expected new path].
const LEGACY_REDIRECTS = [
  ['/personnel', '/people'],
  ['/personnel/new', '/people/new'],
  ['/contractors', '/staff'],
  ['/contractors/new', '/staff/new'],
  ['/temporary-access', '/temporary-passes'],
];

// A resident host (flat A-1204) lands on My home and sees only their own unit's screens.
const HOST_ROLE_BUTTON = /Resident \/ Employee \(Host\)/;
const HOST_PAGES = ['/home', '/visitors', '/visitors/new', '/deliveries', '/notifications', '/account'];
// Site-wide screens a host must not get: each shows the "not authorized" page.
const HOST_DENIED = ['/presence', '/register', '/dashboard', '/people', '/units'];

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not start');
}

async function main() {
  if (!fs.existsSync('dist/server/index.js') || !fs.existsSync(path.join(process.env.CLIENT_DIR ?? 'dist/client', 'index.html'))) {
    console.error('Build first: npm run build');
    process.exit(2);
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'securegate-e2e-'));
  fs.mkdirSync(OUT, { recursive: true });
  const server = spawn(process.execPath, ['dist/server/index.js'], {
    env: { ...process.env, APP_MODE: 'demo', DATA_DIR: dataDir, PORT: String(PORT), HOST: '127.0.0.1', DEMO_PERSONNEL_COUNT: '600' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  const failures = [];
  let checked = 0;
  const browser = await chromium.launch();
  try {
    await waitForServer();

    for (const vp of VIEWPORTS) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !/status of 40[134]/.test(m.text()) && errors.push(`console: ${m.text()}`));

      // Sign in through the demo role selector (real UI).
      await page.goto(`${BASE}/login`);
      await page.getByRole('button', { name: /System Administrator/ }).first().click();
      await page.waitForURL(/\/dashboard/, { timeout: 15000 });

      // Detail pages: open the first record of each module.
      const detailRoutes = [];
      for (const [api, route, path] of DETAIL_SOURCES) {
        const res = await page.request.get(`${BASE}/api${api}`);
        const body = await res.json().catch(() => ({}));
        const first = (body.items ?? body)[0];
        if (first?.id) detailRoutes.push(`${route}/${first.id}${path ?? ''}`);
      }

      for (const route of [...ADMIN_PAGES, ...detailRoutes]) {
        errors.length = 0;
        await page.goto(`${BASE}${route}`);
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await page.waitForTimeout(400);
        const h1 = await page.locator('h1').first().isVisible().catch(() => false);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (!h1) failures.push(`${vp.name} ${route}: no page heading`);
        if (await page.getByText('Could not load this view').first().isVisible().catch(() => false)) failures.push(`${vp.name} ${route}: the page shows a load error`);
        if (overflow > 1) failures.push(`${vp.name} ${route}: horizontal overflow ${overflow}px`);
        if (errors.length) failures.push(`${vp.name} ${route}: ${errors.join(' | ')}`);
        await page.screenshot({ path: path.join(OUT, `${vp.name}${route.replace(/\//g, '_')}.png`) });
        checked++;
      }

      for (const [from, to] of LEGACY_REDIRECTS) {
        await page.goto(`${BASE}${from}`);
        await page.waitForURL((u) => u.pathname === to, { timeout: 5000 }).catch(() => undefined);
        const at = new URL(page.url()).pathname;
        if (at !== to) failures.push(`${vp.name} ${from}: expected a redirect to ${to}, got ${at}`);
        checked++;
      }
      await ctx.close();

      // Host account (resident of A-1204), signed in through the role selector.
      const hctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const hpage = await hctx.newPage();
      const herrors = [];
      hpage.on('pageerror', (e) => herrors.push(`pageerror: ${e.message}`));
      hpage.on('console', (m) => m.type() === 'error' && !/status of 40[134]/.test(m.text()) && herrors.push(`console: ${m.text()}`));
      await hpage.goto(`${BASE}/login`);
      await hpage.getByRole('button', { name: HOST_ROLE_BUTTON }).first().click();
      await hpage.waitForURL(/\/home$/, { timeout: 15000 }).catch(() => failures.push(`${vp.name} host: did not land on /home after sign-in (at ${hpage.url()})`));
      checked++;
      for (const route of HOST_PAGES) {
        herrors.length = 0;
        await hpage.goto(`${BASE}${route}`);
        await hpage.waitForLoadState('networkidle').catch(() => undefined);
        await hpage.waitForTimeout(300);
        const h1 = await hpage.locator('h1').first().isVisible().catch(() => false);
        const overflow = await hpage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (!h1) failures.push(`${vp.name} host ${route}: no page heading`);
        if (await hpage.getByText('Could not load this view').first().isVisible().catch(() => false)) failures.push(`${vp.name} host ${route}: the page shows a load error`);
        if (overflow > 1) failures.push(`${vp.name} host ${route}: horizontal overflow ${overflow}px`);
        if (herrors.length) failures.push(`${vp.name} host ${route}: ${herrors.join(' | ')}`);
        if (route === '/home' && !(await hpage.getByText('A-1204').first().isVisible().catch(() => false))) failures.push(`${vp.name} host /home: unit A-1204 not shown`);
        await hpage.screenshot({ path: path.join(OUT, `${vp.name}_host${route.replace(/\//g, '_')}.png`) });
        checked++;
      }
      for (const route of HOST_DENIED) {
        await hpage.goto(`${BASE}${route}`);
        await hpage.waitForLoadState('networkidle').catch(() => undefined);
        const denied = await hpage.getByText('You are not authorized to view this page').first().isVisible().catch(() => false);
        if (!denied) failures.push(`${vp.name} host ${route}: expected the not-authorized page`);
        checked++;
      }
      await hctx.close();
    }

    // Gate flow as a guard on a tablet-sized screen.
    const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.request.post(`${BASE}/api/auth/demo-login`, { data: { username: 'gm.guard' }, headers: { 'X-SG-Request': '1' } });
    await page.goto(`${BASE}/gate`);
    await page.getByRole('link', { name: /Scan Visitor QR/ }).click();
    await page.getByRole('button', { name: /Visitor pass —/ }).first().click();
    await page.getByText('Verified', { exact: true }).first().waitFor({ timeout: 10000 });
    await page.screenshot({ path: path.join(OUT, 'gate_verified.png') });
    await page.getByRole('button', { name: /Record Entry/ }).click();
    await page.getByText('Recorded at (server time)').waitFor({ timeout: 10000 });
    await page.screenshot({ path: path.join(OUT, 'gate_recorded.png') });
    const ref = (await page.locator('text=/EV-\\d{4}-\\d{7}/').first().textContent())?.match(/EV-\d{4}-\d{7}/)?.[0];
    if (!ref) failures.push('gate: no event reference shown after recording');
    // Persistence across reload.
    await page.goto(`${BASE}/gate/recent`);
    await page.reload();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    if (ref && !(await page.getByText(ref).first().isVisible().catch(() => false))) failures.push(`gate: recorded event ${ref} not visible after reload`);
    if (errors.length) failures.push(`gate: ${errors.join(' | ')}`);
    checked += 3;
    await ctx.close();
  } finally {
    await browser.close();
    server.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  console.log(`\nE2E smoke: ${checked} checks across ${VIEWPORTS.length} viewports; screenshots in ${OUT}`);
  if (failures.length) {
    console.error(`\n${failures.length} problem(s):\n - ${failures.join('\n - ')}`);
    process.exit(1);
  }
  console.log('All checks passed.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
