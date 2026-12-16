/**
 * Headless smoke + evaluation run against a running UrbanFlow server.
 * Usage: node scripts/smoke-detection.mjs [baseUrl] [screenshotPath]
 * Drives the real UI: loads bundled samples, runs YOLO detection,
 * runs the 6-sample evaluation, prints the tables it finds.
 * Exits non-zero if the model fails to load or no results render.
 */
import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const baseUrl = process.argv[2] ?? 'http://localhost:3000';
const screenshotPath = process.argv[3] ?? 'smoke-detection.png';

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache).sort().reverse()) {
      for (const rel of ['chrome-linux/chrome', 'chrome-linux/headless_shell']) {
        const candidate = join(cache, dir, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined; // let playwright-core use its default resolution
}

const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const consoleErrors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => consoleErrors.push(String(err)));

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 60_000 });
  const localDemo = page.getByRole('button', { name: /LOCAL DEMO MODE/ });
  if (await localDemo.count()) await localDemo.click();
  await page.getByText(/MODEL READY|MODEL FAILED/).waitFor({ timeout: 90_000 });
  const modelStatus = await page.locator('text=/MODEL (READY|FAILED)/').first().textContent();
  console.log('Model status:', modelStatus?.trim());
  if (!modelStatus?.includes('READY')) throw new Error('Model did not become ready');

  await page.getByRole('button', { name: /LOAD BUNDLED SAMPLE PHOTOS/ }).click();
  await page.getByRole('button', { name: /RUN DETECTION/ }).click();
  await page.getByText(/RECOMMENDED GREEN TIME/).waitFor({ timeout: 120_000 });
  // Wait until all four approaches have a measured row (no em-dash cells).
  await page.waitForFunction(
    () => {
      const rows = document.querySelectorAll('section[aria-labelledby="timing-heading"] tbody tr');
      return rows.length === 4 && [...rows].every((r) => !r.textContent.includes('—'));
    },
    { timeout: 120_000 },
  );

  const timingTable = await page
    .locator('section[aria-labelledby="timing-heading"] table')
    .innerText();
  console.log('\n--- Timing table ---\n' + timingTable);

  const approachSummaries = await page
    .locator('section[aria-label$="approach"] canvas')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  console.log('\n--- Approach detection summaries ---');
  for (const s of approachSummaries) console.log(s);
  if (approachSummaries.length === 0) throw new Error('No detection canvases rendered');

  await page.getByRole('button', { name: /RUN ON 6 SAMPLES/ }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('section[aria-labelledby="eval-heading"] tbody tr').length >= 6,
    { timeout: 180_000 },
  );
  const evalTable = await page
    .locator('section[aria-labelledby="eval-heading"] table')
    .innerText();
  console.log('\n--- Evaluation table ---\n' + evalTable);

  await page.screenshot({ path: screenshotPath, fullPage: true });
  console.log('\nScreenshot:', screenshotPath);
  if (consoleErrors.length) {
    console.log('\nConsole errors observed:');
    for (const e of consoleErrors) console.log(' -', e.slice(0, 300));
  }
} finally {
  await browser.close();
}
