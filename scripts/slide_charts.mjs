// Two kinds of slide charts, as PNG (2x), into canva-export/charts/:
//   ratings-test1.png / ratings-test2.png   the pilot's self-ratings (real answers)
//   prediction-test2.png                     the researcher's PREDICTION for test 2,
//                                            drawn as flat dashed lines and titled as a
//                                            prediction, so it can never pass for a measurement
//
//   node scripts/slide_charts.mjs
// Colours: the site's light-theme pair (condition A blue, condition B gold),
// checked with the dataviz palette validator (all checks pass).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const OUT = path.resolve(process.env.NF_OUT || 'canva-export', 'charts');
fs.mkdirSync(OUT, { recursive: true });

const C = { a: '#2F5BD3', b: '#B87A10', ink: '#0d1626', muted: '#56607a', faint: '#8a93a8', rule: '#e3e8f0', bg: '#ffffff' };
const FONT = '"Source Serif 4", Georgia, serif';
const MONO = '"IBM Plex Mono", Menlo, monospace';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function frame({ title, subtitle, legend, svg, note }) {
    return `
    <figure id="chart" style="margin:0;padding:28px 32px 22px;width:880px;background:${C.bg};font-family:${FONT};color:${C.ink};border-radius:16px">
        <div style="font-size:22px;font-weight:600;line-height:1.3">${esc(title)}</div>
        <div style="font-size:14px;color:${C.muted};margin-top:4px">${esc(subtitle)}</div>
        <div style="display:flex;gap:22px;margin:14px 0 6px;font-size:13.5px;color:${C.muted}">
            ${legend.map((l) => `<span style="display:inline-flex;align-items:center;gap:7px">${l.swatch}${esc(l.label)}</span>`).join('')}
        </div>
        ${svg}
        <figcaption style="font-size:12.5px;color:${C.muted};margin-top:8px;line-height:1.45">${esc(note)}</figcaption>
    </figure>`;
}

const boxSwatch = (color) => `<i style="width:12px;height:12px;border-radius:3px;background:${color};display:inline-block"></i>`;
const dashSwatch = (color) => `<svg width="22" height="4"><line x1="0" x2="22" y1="2" y2="2" stroke="${color}" stroke-width="2.5" stroke-dasharray="5 4"/></svg>`;

// ---- self-rating bars (1-10) ----------------------------------------------
function ratingChart({ test, question, a, b }) {
    const W = 816, H = 300, m = { top: 16, right: 20, bottom: 52, left: 40 };
    const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    const y = (v) => m.top + ih - (v / 10) * ih;
    const barW = 150;
    const xs = [m.left + iw * 0.3 - barW / 2, m.left + iw * 0.7 - barW / 2];
    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">`;
    [0, 2, 4, 6, 8, 10].forEach((v) => {
        svg += `<line x1="${m.left}" x2="${W - m.right}" y1="${y(v)}" y2="${y(v)}" stroke="${C.rule}" stroke-width="1"/>`;
        svg += `<text x="${m.left - 10}" y="${y(v) + 4}" text-anchor="end" font-family='${MONO}' font-size="12" fill="${C.faint}">${v}</text>`;
    });
    [[a, C.a, xs[0]], [b, C.b, xs[1]]].forEach(([cond, color, x]) => {
        const top = y(cond.value);
        const h = y(0) - top;
        // 4px rounded data end, square at the baseline.
        svg += `<path d="M${x} ${y(0)}V${top + 4}Q${x} ${top} ${x + 4} ${top}H${x + barW - 4}Q${x + barW} ${top} ${x + barW} ${top + 4}V${y(0)}Z" fill="${color}"/>`;
        svg += `<text x="${x + barW / 2}" y="${top - 10}" text-anchor="middle" font-family='${MONO}' font-size="20" font-weight="600" fill="${C.ink}">${cond.value}</text>`;
        svg += `<text x="${x + barW / 2}" y="${y(0) + 24}" text-anchor="middle" font-size="15" fill="${C.ink}">${esc(cond.name)}</text>`;
        void h;
    });
    svg += `<line x1="${m.left}" x2="${W - m.right}" y1="${y(0)}" y2="${y(0)}" stroke="${C.faint}" stroke-width="1"/>`;
    svg += '</svg>';
    return frame({
        title: `${test} · How focused did it feel? (self-rating, 1–10)`,
        subtitle: question,
        legend: [{ swatch: boxSwatch(C.a), label: a.name }, { swatch: boxSwatch(C.b), label: b.name }],
        svg,
        note: 'Pilot, 29 Nov 2026 · one participant · 15-minute study parts · self-rating after each part. One test is one example, not proof.'
    });
}

// ---- self-rating bars for several sessions of the same test ---------------
function groupedRatingChart({ test, question, aName, bName, sessions, note = null }) {
    const W = 816, H = 320, m = { top: 18, right: 20, bottom: 56, left: 40 };
    const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    const y = (v) => m.top + ih - (v / 10) * ih;
    const barW = 96, gap = 2, groupW = iw / sessions.length;
    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">`;
    [0, 2, 4, 6, 8, 10].forEach((v) => {
        svg += `<line x1="${m.left}" x2="${W - m.right}" y1="${y(v)}" y2="${y(v)}" stroke="${C.rule}" stroke-width="1"/>`;
        svg += `<text x="${m.left - 10}" y="${y(v) + 4}" text-anchor="end" font-family='${MONO}' font-size="12" fill="${C.faint}">${v}</text>`;
    });
    sessions.forEach((sess, g) => {
        const cx = m.left + groupW * (g + 0.5);
        [[sess.a, C.a, cx - barW - gap / 2], [sess.b, C.b, cx + gap / 2]].forEach(([value, color, x]) => {
            const top = y(value);
            svg += `<path d="M${x} ${y(0)}V${top + 4}Q${x} ${top} ${x + 4} ${top}H${x + barW - 4}Q${x + barW} ${top} ${x + barW} ${top + 4}V${y(0)}Z" fill="${color}"/>`;
            svg += `<text x="${x + barW / 2}" y="${top - 10}" text-anchor="middle" font-family='${MONO}' font-size="20" font-weight="600" fill="${C.ink}">${value}</text>`;
        });
        svg += `<text x="${cx}" y="${y(0) + 24}" text-anchor="middle" font-size="15" fill="${C.ink}">${esc(sess.label)}</text>`;
    });
    svg += `<line x1="${m.left}" x2="${W - m.right}" y1="${y(0)}" y2="${y(0)}" stroke="${C.faint}" stroke-width="1"/>`;
    svg += '</svg>';
    return frame({
        title: `${test} · How focused did it feel? (self-rating, 1–10)`,
        subtitle: question,
        legend: [{ swatch: boxSwatch(C.a), label: aName }, { swatch: boxSwatch(C.b), label: bName }],
        svg,
        note: note || `Pilot, 29 Nov 2026 · ${sessions.length} sessions, one participant each (n = ${sessions.length}) · 15-minute study parts · self-rating after each part. A first sign, not proof.`
    });
}

// ---- prediction: two flat dashed lines over 15 minutes --------------------
function predictionChart({ test, question, a, b }) {
    const W = 816, H = 320, m = { top: 18, right: 230, bottom: 44, left: 40 };
    const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    const x = (min) => m.left + (min / 15) * iw;
    const y = (v) => m.top + ih - (v / 100) * ih;
    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">`;
    [0, 25, 50, 75, 100].forEach((v) => {
        svg += `<line x1="${m.left}" x2="${m.left + iw}" y1="${y(v)}" y2="${y(v)}" stroke="${C.rule}" stroke-width="1"/>`;
        svg += `<text x="${m.left - 10}" y="${y(v) + 4}" text-anchor="end" font-family='${MONO}' font-size="12" fill="${C.faint}">${v}</text>`;
    });
    [0, 5, 10, 15].forEach((v) => {
        svg += `<text x="${x(v)}" y="${m.top + ih + 18}" text-anchor="middle" font-family='${MONO}' font-size="12" fill="${C.faint}">${v}</text>`;
    });
    svg += `<text x="${m.left + iw}" y="${H - 4}" text-anchor="end" font-size="12.5" fill="${C.muted}">Minute of studying</text>`;
    [[a, C.a], [b, C.b]].forEach(([cond, color]) => {
        svg += `<line x1="${x(0)}" x2="${x(15)}" y1="${y(cond.value)}" y2="${y(cond.value)}" stroke="${color}" stroke-width="2.5" stroke-dasharray="7 6" stroke-linecap="round"/>`;
        svg += `<text x="${x(15) + 12}" y="${y(cond.value) + 5}" font-size="14" fill="${C.ink}">${esc(cond.name)} ≈ ${cond.value}</text>`;
    });
    svg += '</svg>';
    return frame({
        title: `${test} · PREDICTION (hypothesis): average focus score`,
        subtitle: question,
        legend: [{ swatch: dashSwatch(C.a), label: `${a.name} (predicted)` }, { swatch: dashSwatch(C.b), label: `${b.name} (predicted)` }],
        svg,
        note: 'Researcher\'s estimate from observing the pilot — NOT measured. The headband sent no data in the pilot, so these lines show what the next EEG test is expected to find.'
    });
}

// T0-T3: the four charts to send to the team (one file each, in canva-export/send/).
//   T0 phone, session 1   T1 phone, session 2   T2 lyrics   T3 all three sessions
const SEND = {
    'T0-phone-session1.png': ratingChart({
        test: 'T0 · Phone', question: 'Does a phone on my desk make it harder to focus?',
        a: { name: 'Phone on the desk', value: 6 }, b: { name: 'Phone put away', value: 8 }
    }),
    'T1-phone-session2.png': ratingChart({
        test: 'T1 · Phone', question: 'Does a phone on my desk make it harder to focus?',
        a: { name: 'Phone on the desk', value: 6 }, b: { name: 'Phone put away', value: 7 }
    }),
    'T2-lyrics.png': ratingChart({
        test: 'T2 · Lyrics', question: 'Does music with lyrics make it harder to focus?',
        a: { name: 'Music with lyrics', value: 3 }, b: { name: 'No lyrics / focus music', value: 5 }
    }),
    'T3-all-sessions.png': groupedRatingChart({
        test: 'T3 · All pilot sessions', question: 'Self-rating, with and without the distraction',
        note: 'Pilot, 29 Nov 2026 · 3 sessions from 2 students (T0 and T1 two students; T2 one of them) · 15-minute study parts · self-rating after each part. A first sign, not proof.',
        aName: 'With the distraction', bName: 'Without the distraction',
        sessions: [
            { label: 'T0 · Phone', a: 6, b: 8 },
            { label: 'T1 · Phone', a: 6, b: 7 },
            { label: 'T2 · Lyrics', a: 3, b: 5 }
        ]
    })
};

const CHARTS = {
    'ratings-test1.png': groupedRatingChart({
        test: 'Test 1', question: 'Does a phone on my desk make it harder to focus?',
        aName: 'Phone on the desk', bName: 'Phone put away',
        sessions: [{ label: 'Session 1 (Test 0)', a: 6, b: 8 }, { label: 'Session 2 (Test 1)', a: 6, b: 7 }]
    }),
    'ratings-test2.png': ratingChart({
        test: 'Test 2', question: 'Does music with lyrics make it harder to focus?',
        a: { name: 'Music with lyrics', value: 3 }, b: { name: 'No lyrics / focus music', value: 5 }
    }),
    'prediction-test2.png': predictionChart({
        test: 'Test 2', question: 'Does music with lyrics make it harder to focus?',
        a: { name: 'Music with lyrics', value: 60 }, b: { name: 'No lyrics / focus music', value: 71 }
    })
};

const fontCss = fs.readFileSync(path.resolve('vendor/fonts/source-serif-4/source-serif-4.css'), 'utf8')
    .replace(/url\((['"]?)(?!data:)([^'")]+)\1\)/g, (all, q, file) => `url("file://${path.resolve('vendor/fonts/source-serif-4', file)}")`);
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
for (const [name, html] of [...Object.entries(CHARTS), ...Object.entries(SEND).map(([n, h]) => [`send/${n}`, h])]) {
    fs.mkdirSync(path.dirname(path.join(OUT, name)), { recursive: true });
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${fontCss} body{margin:0;padding:20px;background:#eef3f9}</style></head><body>${html}</body></html>`);
    await page.waitForTimeout(300);
    await (await page.$('#chart')).screenshot({ path: path.join(OUT, name) });
    console.log('wrote', path.join(OUT, name));
}
await browser.close();
