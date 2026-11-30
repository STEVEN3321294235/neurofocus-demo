// Pictures and files of the results page for slides (Canva / Google Slides).
//
// Runs the study (continuous) test in the browser the way the 29 Nov pilot
// ran: EEG mode chosen, the headband sends nothing, the opt-in fallback
// carries on with simulated EEG. The results page states this itself
// ("EEG mode · the headband sent no data ... simulated EEG (fallback)").
// Only the self-ratings are entered by hand: they are the pilot's real answers.
//
//   python3 serve_local.py            (no eeg_bridge.py running)
//   node scripts/canva_shots.mjs      real length: 15 min parts, 5 min switch
//   node scripts/canva_shots.mjs --fast   one minute = one second (layout check)
//
// Output: canva-export/<test>/  results.png, figure-1.png, figure-2.png,
// results.pdf and the three CSV files.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.NF_BASE || 'http://localhost:8000';
const OUT = path.resolve(process.env.NF_OUT || 'canva-export');
const USER = process.env.NF_USER || 'CK';
const LANG = process.env.NF_LANG || 'en';
const FAST = process.argv.includes('--fast');

// Self-ratings from the pilot (1-10). 'on' = condition A, 'off' = condition B.
const TESTS = [
    { id: 'test1-phone', variable: 'phone', ratings: { on: 6, off: 8 } },
    { id: 'test2-lyrics', variable: 'lyrics', ratings: { on: 3, off: 5 } }
];

const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);

async function runOne(browser, test) {
    const dir = path.join(OUT, test.id);
    fs.mkdirSync(dir, { recursive: true });
    // Dates on the page and in file names in Hong Kong time.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true, timezoneId: 'Asia/Hong_Kong' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.addInitScript(([user, lang]) => {
        try {
            localStorage.setItem('current_user', user);
            localStorage.setItem('game_lang', lang);
            localStorage.setItem('nf_lab_eeg_fallback', '1');
            localStorage.setItem('theme', 'light');
            sessionStorage.setItem('nf_intro_seen', '1');
        } catch (e) { /* ignore */ }
    }, [USER, LANG]);
    await page.goto(`${BASE}/${FAST ? '?fast=1' : ''}#home`);
    await page.waitForSelector('[data-lab-start]');
    await page.$eval('[data-lab-start]', (b) => b.click());
    await page.waitForSelector(`[data-variable="${test.variable}"]:not([disabled])`);
    await page.click(`[data-variable="${test.variable}"]`);
    await page.click('[data-measure="continuous"]');
    await page.click('[data-mode="eeg"]');
    await page.waitForSelector('#lab-layer [data-stage="check"]', { timeout: 120000 });
    await page.waitForSelector('[data-check-go]:not([disabled])', { timeout: 60000 });
    await page.click('[data-check-go]');
    await page.click('[data-stage="study-intro"] [data-card-go]');
    await page.waitForSelector('[data-stage="cond-intro"]', { timeout: 120000 });
    const first = await page.getAttribute('[data-stage="cond-intro"]', 'data-cond');
    const second = first === 'on' ? 'off' : 'on';
    log(test.id, 'first condition:', first);
    await page.click('[data-stage="cond-intro"] [data-card-go]');
    const long = { timeout: 40 * 60 * 1000 };
    await page.waitForSelector('[data-stage="rate"]', long);
    await page.click(`[data-rate="${test.ratings[first]}"]`);
    await page.click('[data-rate-go]');
    await page.waitForSelector('[data-switch-go]:not([disabled])', long);
    await page.click('[data-switch-go]');
    await page.waitForSelector('[data-stage="rate"]', long);
    await page.click(`[data-rate="${test.ratings[second]}"]`);
    await page.click('[data-rate-go]');
    await page.waitForSelector('.page-lab-results', { timeout: 60000 });
    log(test.id, 'results page');

    // Settle the page: every row and figure fully drawn, no animation half-way.
    await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
        window.scrollTo(0, 0);
    });
    await page.waitForTimeout(2500);
    // A ?fast=1 layout check says so on the page; the real run has no such line.
    await page.screenshot({ path: path.join(dir, 'results.png'), fullPage: true });
    const figures = await page.$$('.nb-figure');
    for (let i = 0; i < figures.length; i += 1) {
        await figures[i].screenshot({ path: path.join(dir, `figure-${i + 1}.png`) });
    }
    await page.emulateMedia({ media: 'print' });
    await page.evaluate(() => { document.body.dataset.theme = 'light'; document.body.classList.add('nb-printing'); window.dispatchEvent(new Event('resize')); });
    await page.waitForTimeout(800);
    await page.pdf({ path: path.join(dir, 'results.pdf'), format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
    await page.emulateMedia({ media: 'screen' });
    for (const kind of ['study-summary', 'study-seconds', 'study-markers']) {
        const [download] = await Promise.all([page.waitForEvent('download'), page.click(`[data-export="${kind}"]`)]);
        await download.saveAs(path.join(dir, download.suggestedFilename()));
    }
    const record = await page.evaluate(() => {
        const all = JSON.parse(localStorage.getItem('nf_lab_sessions_v1') || '[]');
        const r = all[all.length - 1];
        return { source: r.source, fallback: r.fallback, segmentSec: r.segmentSec, order: r.order, ratings: [r.conditions.on.rating, r.conditions.off.rating], focus: [r.conditions.on.signal.focusMean, r.conditions.off.signal.focusMean], verdict: r.comparison.verdict };
    });
    fs.writeFileSync(path.join(dir, 'record.json'), JSON.stringify({ ...record, errors }, null, 2));
    log(test.id, 'done', JSON.stringify(record), errors.length ? `errors: ${errors.join(' | ')}` : '');
    await context.close();
}

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
// One test at a time: two at once can stall the browser for over a second,
// and a stalled second is logged as "no reading" rather than made up.
// --only=test2-lyrics runs just that test.
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1];
for (const test of TESTS.filter((x) => !only || x.id === only)) {
    await runOne(browser, test).catch((e) => log(test.id, 'FAILED', e.message));
}
await browser.close();
