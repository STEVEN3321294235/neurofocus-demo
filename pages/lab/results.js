// "Your answer": the results page of the experiment mode.
//
// Reads the finished test from local storage (pages/lab/labStore.js), so it
// survives a refresh. Layout, top to bottom:
//   the question -> one-sentence answer -> small print
//   -> three rows, each with a blue bar (phone on the desk) and a gold bar
//      (phone out of the room): task, brainwaves, how it felt
//   -> do the three agree? -> downloads -> earlier tests of this account

import { t } from '../../app/i18n.js?v=2026-07-28-2';
import { getState, resetFlowState, setState } from '../../app/state.js';
import { getLastSession, listSessions, isStudySession } from './labStore.js?v=2026-07-28-2';
import {
    summaryCsv, secondsCsv, trialsCsv, fileName, downloadCsv, summaryPool,
    studySummaryCsv, studySecondsCsv, studyMarkersCsv
} from './labCsv.js?v=2026-07-28-2';
import { conditionsForOrder } from './labAnalysis.js?v=2026-07-28-2';
import { figuresHTML, mountFigures, studyFiguresHTML, mountStudyFigures } from './charts.js?v=2026-07-28-2';
import { labelsFor, variableKey } from './labVariables.js?v=2026-07-28-2';
import { backdropHTML, bindThemeToggle, rollLabel, startReveals, themeToggleHTML } from '../../components/motion.js?v=2026-07-28-2';

function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function fill(text, vars = {}) {
    return Object.keys(vars).reduce((out, key) => out.replace(`{${key}}`, vars[key]), text);
}

// Names of the two conditions for the test on screen (set in render()):
// null = the original phone comparison.
let activeLabels = null;
const condName = (cond) => (activeLabels ? activeLabels[cond] : t(cond === 'on' ? 'lab_cond_on' : 'lab_cond_off'));

// One short line saying which input was used, when it was not the headband.
function inputNote(session) {
    if (session.source === 'eeg') return '';
    const key = session.fallback === 'eeg'
        ? 'labres_source_fallback'
        : (session.source === 'camera' ? 'labres_source_camera' : 'labres_source_demo');
    return `<p class="nb-source-note" data-source-note="${esc(session.fallback === 'eeg' ? 'fallback' : session.source)}">${esc(t(key))}</p>`;
}

function exportExtrasHTML() {
    return `
        <div class="nb-actions nb-export-extra">
            <button type="button" class="nb-btn" data-export-pdf>${esc(t('labres_export_pdf'))}</button>
            <button type="button" class="nb-btn" data-export-png>${esc(t('labres_export_png'))}</button>
            <button type="button" class="nb-btn" data-export-all>${esc(t('labres_export_all'))}</button>
        </div>`;
}

// ---- PDF (A4, through the browser's "Save as PDF") and PNG ------------------
function printPdf() {
    const body = document.body;
    const before = body.dataset.theme;
    body.dataset.theme = 'light';
    body.classList.add('nb-printing');
    window.dispatchEvent(new Event('resize'));
    const restore = () => {
        body.classList.remove('nb-printing');
        if (before) body.dataset.theme = before; else delete body.dataset.theme;
        window.dispatchEvent(new Event('resize'));
        window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    setTimeout(() => { try { window.print(); } catch (e) { restore(); } }, 300);
}

let htmlToImagePromise = null;
function loadHtmlToImage() {
    if (window.htmlToImage) return Promise.resolve(window.htmlToImage);
    if (!htmlToImagePromise) {
        htmlToImagePromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/vendor/html-to-image/html-to-image.js';
            script.onload = () => resolve(window.htmlToImage);
            script.onerror = () => { htmlToImagePromise = null; reject(new Error('html-to-image unavailable')); };
            document.head.appendChild(script);
        });
    }
    return htmlToImagePromise;
}

async function savePng(node, name) {
    const lib = await loadHtmlToImage();
    const bg = getComputedStyle(document.body).backgroundColor || '#ffffff';
    const url = await lib.toPng(node, {
        pixelRatio: 2,
        backgroundColor: bg,
        filter: (el) => !(el.dataset && el.dataset.noPng !== undefined)
    });
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
}

// The one-sentence answer, built from the numbers.
export function buildVerdict(cmp) {
    if (!cmp || cmp.verdict !== 'clear') return t('labres_same');
    const task = cmp.task;
    // Counted over the same number of questions in both tests (see
    // labAnalysis.compareConditions), so it never contradicts the accuracy bars.
    const n = Math.abs(task.rightGap);
    const right = n === 0
        ? t('labres_same_right')
        : fill(t(task.rightGap > 0 ? 'labres_more_right' : 'labres_fewer_right'), { n });
    const rightDir = Math.sign(task.rightGap);
    const secs = task.rtGapMs === null ? null : Math.abs(task.rtGapMs) / 1000;
    const speedDir = secs === null || secs < 0.005 ? 0 : Math.sign(task.rtGapMs);
    const speed = speedDir === 0
        ? t('labres_same_speed')
        : fill(t(speedDir > 0 ? 'labres_faster' : 'labres_slower'), { s: secs.toFixed(2) });
    // "but" when one half is better and the other worse.
    const opposed = rightDir !== 0 && speedDir !== 0 && rightDir !== speedDir;
    const worse = !opposed && (rightDir < 0 || speedDir < 0) && rightDir <= 0 && speedDir <= 0;
    const prefix = prefixText(worse);
    // No reaction time to compare (one test had no correct answers at all):
    // say only what is known.
    if (secs === null) return `${prefix}${right}${t('labres_end')}`;
    return `${prefix}${right}${t(opposed ? 'labres_join_but' : 'labres_join')}${speed}${t('labres_end')}`;
}

function dirText(dir, tradeOff = false) {
    if (tradeOff) return t('labres_dir_mixed');
    // Comparisons other than the phone one name their own conditions.
    if (activeLabels && dir > 0) return fill(t('labres_dir_better_var'), { b: activeLabels.off });
    if (activeLabels && dir < 0) return fill(t('labres_dir_better_var'), { b: activeLabels.on });
    if (dir > 0) return t('labres_dir_better');
    if (dir < 0) return t('labres_dir_worse');
    return t('labres_dir_same');
}

// Verdict prefix: "With your phone away, you ..." or the stored condition name.
function prefixText(worse) {
    if (activeLabels) return fill(t(worse ? 'labres_prefix_worse_var' : 'labres_prefix_var'), { b: activeLabels.off });
    return t(worse ? 'labres_prefix_worse' : 'labres_prefix');
}

// Two bars for one measure. `max` fixes the scale; `format` writes the number.
function barPair({ label, on, off, max, format, hint = '', nameOf = condName }) {
    const bar = (cond, value) => {
        const has = Number.isFinite(value);
        const ratio = has && max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
        return `
            <div class="nb-bar" data-cond="${cond}">
                <span class="nb-bar-name">${esc(nameOf(cond))}</span>
                <span class="nb-bar-track"><i class="nb-bar-fill" data-grow="${ratio.toFixed(4)}"></i></span>
                <span class="nb-bar-value nb-mono" ${has ? `data-count="${value}" data-format="${format}"` : ''}>${has ? '0' : '—'}</span>
            </div>`;
    };
    return `
        <div class="nb-measure">
            <div class="nb-measure-label">${esc(label)}${hint ? `<span class="nb-measure-hint">· ${esc(hint)}</span>` : ''}</div>
            ${bar('on', on)}
            ${bar('off', off)}
        </div>`;
}

function renderRows(session) {
    const { on, off } = session.conditions;
    const cmp = session.comparison;
    const source = session.source;

    const rtMax = Math.max(on.task.meanRtMs || 0, off.task.meanRtMs || 0, 1) / 1000;
    const taskRow = `
        <section class="nb-row" data-row="task" data-reveal>
            <header class="nb-row-head">
                <h2><span class="nb-row-no nb-mono">1</span>${esc(t('labres_row_task'))}</h2>
                <span class="nb-row-dir" data-dir="${cmp.task.dir}">${esc(dirText(cmp.task.dir, cmp.task.tradeOff))}</span>
            </header>
            ${barPair({ label: t('labres_accuracy'), on: on.task.accuracyPct, off: off.task.accuracyPct, max: 100, format: 'pct' })}
            ${barPair({ label: t('labres_rt'), hint: t('labres_unit_sec'), on: (on.task.meanRtMs ?? NaN) / 1000, off: (off.task.meanRtMs ?? NaN) / 1000, max: rtMax, format: 'sec' })}
            <p class="nb-fine nb-mono-numbers">
                ${esc(condName('on'))}：${esc(fill(t('labres_answers_count'), { c: on.task.correct, n: on.task.answered }))}　
                ${esc(condName('off'))}：${esc(fill(t('labres_answers_count'), { c: off.task.correct, n: off.task.answered }))}
            </p>
        </section>`;

    const signalValid = cmp.signal.valid;
    const hasBands = on.signal.hasBands && off.signal.hasBands;
    const indexMax = Math.max(on.signal.indexMean || 0, off.signal.indexMean || 0, 0.001);
    let signalBody;
    if (!signalValid) {
        signalBody = `
            <p class="nb-invalid" data-signal-invalid>${esc(t('labres_signal_invalid'))}</p>
            <p class="nb-fine nb-mono-numbers">${esc(fill(t('labres_signal_seconds'), { a: on.signal.goodSeconds, b: off.signal.goodSeconds }))}</p>`;
    } else {
        signalBody = `
            ${barPair({ label: t('labres_focus'), on: on.signal.focusMean, off: off.signal.focusMean, max: 100, format: 'int' })}
            ${source === 'eeg' && hasBands
                ? barPair({ label: t('labres_index'), on: on.signal.indexMean, off: off.signal.indexMean, max: indexMax, format: 'index' })
                : ''}
            ${source === 'eeg' ? `<p class="nb-fine">${esc(hasBands ? t('labres_index_note') : t('labres_no_bands'))}</p>` : ''}`;
    }
    const signalRow = `
        <section class="nb-row" data-row="signal" data-valid="${signalValid ? '1' : '0'}" data-reveal style="--d:80ms">
            <header class="nb-row-head">
                <h2><span class="nb-row-no nb-mono">2</span>${esc(t(`labres_row_signal_${source}`))}</h2>
                ${signalValid ? `<span class="nb-row-dir" data-dir="${cmp.signal.dir}">${esc(dirText(cmp.signal.dir))}</span>` : ''}
            </header>
            ${signalBody}
        </section>`;

    const selfRow = `
        <section class="nb-row" data-row="self" data-reveal style="--d:160ms">
            <header class="nb-row-head">
                <h2><span class="nb-row-no nb-mono">3</span>${esc(t('labres_row_self'))}</h2>
                <span class="nb-row-dir" data-dir="${cmp.rating.dir}">${esc(dirText(cmp.rating.dir))}</span>
            </header>
            ${barPair({ label: t('labres_rating'), on: on.rating, off: off.rating, max: 10, format: 'int', hint: t('labres_unit_of_10') })}
        </section>`;

    return taskRow + signalRow + selfRow;
}

function renderAgreement(cmp) {
    const two = cmp.compared < 3;
    const key = `labres_${cmp.agree ? 'agree' : 'disagree'}_${two ? '2' : '3'}`;
    return `
        <div class="nb-agree" data-agree="${cmp.agree ? '1' : '0'}" data-reveal>
            <strong>${esc(t(key))}</strong>
            ${two ? `<span>${esc(t('labres_two_only'))}</span>` : ''}
        </div>`;
}

function formatDate(iso) {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function renderHistory(sessions, currentId) {
    const current = sessions.find((s) => s.id === currentId);
    const earlier = sessions.filter((s) => s.id !== currentId && !isStudySession(s) && variableKey(s) === variableKey(current)).slice(-8).reverse();
    if (!earlier.length) return `<p class="nb-fine">${esc(t('labres_history_empty'))}</p>`;
    const rows = earlier.map((s) => `
        <tr>
            <td class="nb-mono">${esc(formatDate(s.startedAt))}</td>
            <td class="nb-mono">${s.conditions.on.task.accuracyPct ?? '—'}% → ${s.conditions.off.task.accuracyPct ?? '—'}%</td>
            <td class="nb-mono">${s.conditions.on.task.meanRtMs !== null ? (s.conditions.on.task.meanRtMs / 1000).toFixed(2) : '—'} → ${s.conditions.off.task.meanRtMs !== null ? (s.conditions.off.task.meanRtMs / 1000).toFixed(2) : '—'}</td>
            <td>${esc(dirText(s.comparison.task.dir, s.comparison.task.tradeOff))}</td>
        </tr>`).join('');
    return `
        <div class="nb-table-wrap">
            <table class="nb-table">
                <thead><tr>
                    <th>${esc(t('labres_history_date'))}</th>
                    <th>${esc(t('labres_accuracy'))}</th>
                    <th>${esc(t('labres_rt'))} · ${esc(t('labres_unit_sec'))}</th>
                    <th>${esc(t('labres_history_result'))}</th>
                </tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
        <p class="nb-fine"><span class="nb-swatch" data-cond="on"></span>${esc(condName('on'))} → <span class="nb-swatch" data-cond="off"></span>${esc(condName('off'))}</p>`;
}

const FORMATS = {
    pct: (v) => `${v.toFixed(1)}%`,
    sec: (v) => v.toFixed(2),
    int: (v) => String(Math.round(v)),
    index: (v) => v.toFixed(2)
};

// Bars grow from zero and numbers count up. Only transform changes (the bar is
// scaled, never resized). With "reduce motion" on, everything lands at once.
function animateIn(root) {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const rows = Array.from(root.querySelectorAll('.nb-row'));
    const finish = (scope) => {
        scope.querySelectorAll('[data-grow]').forEach((el) => { el.style.transform = `scaleX(${el.dataset.grow})`; });
        scope.querySelectorAll('[data-count]').forEach((el) => { el.textContent = FORMATS[el.dataset.format](Number(el.dataset.count)); });
    };
    if (reduce || !('IntersectionObserver' in window)) {
        root.classList.add('nb-no-motion');
        finish(root);
        return () => {};
    }
    const frames = new Set();
    // Each row's bars grow and its numbers count up when the row scrolls in.
    const play = (row) => {
        row.querySelectorAll('[data-grow]').forEach((el) => { el.style.transform = `scaleX(${el.dataset.grow})`; });
        const counts = Array.from(row.querySelectorAll('[data-count]'));
        const startedAt = performance.now();
        const DURATION = 1100;
        const step = (now) => {
            const p = Math.min(1, (now - startedAt) / DURATION);
            const eased = 1 - (1 - p) ** 4;
            counts.forEach((el) => { el.textContent = FORMATS[el.dataset.format](Number(el.dataset.count) * eased); });
            if (p < 1) { const id = requestAnimationFrame(step); frames.add(id); }
        };
        frames.add(requestAnimationFrame(step));
    };
    const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            observer.unobserve(entry.target);
            setTimeout(() => play(entry.target), 250);
        });
    }, { threshold: 0.25 });
    rows.forEach((row) => observer.observe(row));
    return () => {
        observer.disconnect();
        frames.forEach((id) => cancelAnimationFrame(id));
    };
}

// =============================================================================
// Study (continuous) tests: brainwaves and self-rating only
// =============================================================================
const studyName = (cond) => (activeLabels ? activeLabels[cond] : t(cond === 'on' ? 'lab_cond_on' : 'study_cond_off'));

export function buildStudyVerdict(cmp) {
    if (!cmp || cmp.verdict === 'signal-invalid') return t('studyres_signal_invalid');
    if (cmp.verdict !== 'clear') return t('studyres_same');
    const n = Math.abs(cmp.signal.focusGap).toFixed(0);
    if (activeLabels) {
        return fill(t(cmp.signal.focusGap > 0 ? 'studyres_higher_var' : 'studyres_lower_var'), { n, b: activeLabels.off });
    }
    return fill(t(cmp.signal.focusGap > 0 ? 'studyres_higher_away' : 'studyres_lower_away'), { n });
}

function renderStudyRows(session) {
    const { on, off } = session.conditions;
    const cmp = session.comparison;
    const source = session.source;
    const signalValid = cmp.signal.valid;
    const hasBands = on.signal.hasBands && off.signal.hasBands;
    const indexMax = Math.max(on.signal.indexMean || 0, off.signal.indexMean || 0, 0.001);
    const seconds = `<p class="nb-fine nb-mono-numbers">${esc(fill(t('studyres_good_seconds'), {
        a: on.signal.goodSeconds, b: off.signal.goodSeconds, k: on.signal.neededSeconds, n: on.signal.seconds
    }))}</p>`;
    const signalBody = !signalValid
        ? `<p class="nb-invalid" data-signal-invalid>${esc(t('studyres_signal_invalid_row'))}</p>${seconds}`
        : `${barPair({ label: t('labres_focus'), on: on.signal.focusMean, off: off.signal.focusMean, max: 100, format: 'int', nameOf: studyName })}
           ${source === 'eeg' && hasBands
                ? barPair({ label: t('labres_index'), on: on.signal.indexMean, off: off.signal.indexMean, max: indexMax, format: 'index', nameOf: studyName })
                : ''}
           ${source === 'eeg' ? `<p class="nb-fine">${esc(hasBands ? t('labres_index_note') : t('labres_no_bands'))}</p>` : ''}
           ${seconds}`;
    return `
        <section class="nb-row" data-row="signal" data-valid="${signalValid ? '1' : '0'}" data-reveal>
            <header class="nb-row-head">
                <h2><span class="nb-row-no nb-mono">1</span>${esc(t(session.fallback === 'eeg' ? 'labres_row_signal_fallback' : `labres_row_signal_${source}`))}</h2>
                ${signalValid ? `<span class="nb-row-dir" data-dir="${cmp.signal.dir}">${esc(dirText(cmp.signal.dir))}</span>` : ''}
            </header>
            ${signalBody}
        </section>
        <section class="nb-row" data-row="self" data-reveal style="--d:80ms">
            <header class="nb-row-head">
                <h2><span class="nb-row-no nb-mono">2</span>${esc(t('labres_row_self'))}</h2>
                <span class="nb-row-dir" data-dir="${cmp.rating.dir}">${esc(dirText(cmp.rating.dir))}</span>
            </header>
            ${barPair({ label: t('labres_rating'), on: on.rating, off: off.rating, max: 10, format: 'int', hint: t('labres_unit_of_10'), nameOf: studyName })}
        </section>`;
}

function renderStudyAgreement(cmp) {
    const text = cmp.compared < 2
        ? t('studyres_rating_only')
        : t(cmp.agree ? 'labres_agree_2' : 'labres_disagree_2');
    return `<div class="nb-agree" data-agree="${cmp.agree ? '1' : '0'}" data-reveal><strong>${esc(text)}</strong></div>`;
}

function renderStudyMarkers(session) {
    const list = (session.markers || []).filter((m) => m.label !== 'resumed');
    const count = (label) => list.filter((m) => m.label === label).length;
    const parts = ['looked_at_phone', 'someone_entered', 'other', 'unlabelled']
        .filter((label) => count(label) > 0)
        .map((label) => `${t(`study_marker_${label}`)} ${count(label)}`);
    const recovered = (session.recovered || []).length;
    return `
        <p class="nb-fine nb-mono-numbers" data-markers="${list.length}">
            ${esc(fill(t('studyres_markers'), { n: list.length }))}${parts.length ? `：${esc(parts.join('、'))}` : ''}
            ${recovered ? `<br>${esc(fill(t('studyres_recovered'), { n: recovered }))}` : ''}
        </p>`;
}

function renderStudyHistory(sessions, currentId) {
    const current = sessions.find((s) => s.id === currentId);
    const earlier = sessions.filter((s) => s.id !== currentId && isStudySession(s) && !s.dev && variableKey(s) === variableKey(current)).slice(-8).reverse();
    if (!earlier.length) return `<p class="nb-fine">${esc(t('labres_history_empty'))}</p>`;
    const num = (v) => (Number.isFinite(v) ? Math.round(v) : '—');
    const rows = earlier.map((s) => `
        <tr>
            <td class="nb-mono">${esc(formatDate(s.startedAt))}</td>
            <td class="nb-mono">${num(s.conditions.on.signal.focusMean)} → ${num(s.conditions.off.signal.focusMean)}</td>
            <td class="nb-mono">${num(s.conditions.on.rating)} → ${num(s.conditions.off.rating)}</td>
            <td>${esc(s.comparison.signal.valid ? dirText(s.comparison.signal.dir) : t('studyres_history_no_signal'))}</td>
        </tr>`).join('');
    return `
        <div class="nb-table-wrap">
            <table class="nb-table">
                <thead><tr>
                    <th>${esc(t('labres_history_date'))}</th>
                    <th>${esc(t('labres_focus'))}</th>
                    <th>${esc(t('labres_rating'))}</th>
                    <th>${esc(t('labres_history_result'))}</th>
                </tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
        <p class="nb-fine"><span class="nb-swatch" data-cond="on"></span>${esc(studyName('on'))} → <span class="nb-swatch" data-cond="off"></span>${esc(studyName('off'))}</p>`;
}

function renderStudyPage(session, state) {
    const [first, second] = conditionsForOrder(session.order);
    return `
        <main class="page page-lab-results nb-page" data-session="${esc(session.id)}" data-source="${esc(session.source)}" data-measure="continuous">
            ${backdropHTML()}
            <section class="nb-shell">
                <header class="nb-top" data-reveal>
                    <span class="nb-brand">NeuroFocus</span>
                    <span class="nb-top-actions">
                        <span class="nb-top-meta nb-mono">${esc(session.user)} · ${esc(formatDate(session.startedAt))}</span>
                        ${themeToggleHTML(t)}
                    </span>
                </header>

                <p class="nb-eyebrow" data-reveal>${esc(t('studyres_title'))}</p>
                <h1 class="nb-question" data-reveal style="--d:60ms">${esc(labelsFor(session).question)}</h1>
                <p class="nb-verdict" data-verdict="${esc(session.comparison.verdict)}" data-split="150">${esc(buildStudyVerdict(session.comparison))}</p>
                <p class="nb-two-metrics" data-two-metrics data-reveal style="--d:400ms">${esc(t('studyres_two_metrics'))}</p>
                <p class="nb-fine nb-note" data-reveal style="--d:500ms">${esc(t('studyres_note'))}</p>
                ${session.dev ? `<p class="nb-rehearsal" data-dev-run>${esc(t('labres_dev_run'))}</p>` : ''}
                ${inputNote(session)}

                <div class="nb-legend" data-reveal>
                    <span><i class="nb-swatch" data-cond="on"></i>${esc(studyName('on'))}</span>
                    <span><i class="nb-swatch" data-cond="off"></i>${esc(studyName('off'))}</span>
                </div>

                <div class="nb-rows">${renderStudyRows(session)}</div>

                ${renderStudyAgreement(session.comparison)}
                ${renderStudyMarkers(session)}

                <section class="nb-section-head" data-reveal>
                    <p class="nb-eyebrow">${esc(t('labres_figures_title'))}</p>
                    <h2>${esc(t('labres_figures_lead'))}</h2>
                </section>
                ${studyFiguresHTML(session, t)}

                <p class="nb-fine" data-order="${esc(session.order)}">${esc(fill(t('labres_order'), { a: studyName(first), b: studyName(second) }))}</p>

                <section class="nb-block" data-reveal>
                    <h2>${esc(t('labres_export_title'))}</h2>
                    <p class="nb-fine">${esc(t('labres_export_lead'))}</p>
                    <div class="nb-actions">
                        <button type="button" class="nb-btn" data-export="study-summary">${esc(t('labres_export_summary'))}</button>
                        <button type="button" class="nb-btn" data-export="study-seconds">${esc(t('labres_export_seconds'))}</button>
                        <button type="button" class="nb-btn" data-export="study-markers">${esc(t('study_export_markers'))}</button>
                    </div>
                    ${exportExtrasHTML()}
                </section>

                <section class="nb-block" data-reveal>
                    <h2>${esc(t('labres_history_title'))}</h2>
                    ${renderStudyHistory(listSessions(state.currentUser), session.id)}
                </section>

                <div class="nb-actions nb-actions-end">
                    <button type="button" class="nb-btn nb-btn-primary" data-lab-again>${rollLabel(esc(t('labres_again')))}</button>
                    <button type="button" class="nb-btn" data-lab-home>${rollLabel(esc(t('back_home')))}</button>
                </div>
            </section>
        </main>`;
}

let stopAnimation = () => {};

export default {
    render() {
        const state = getState();
        const session = getLastSession(state.currentUser);
        if (!session) {
            return `
                <main class="page page-lab-results nb-page">
                    ${backdropHTML()}
                    <section class="nb-shell nb-shell-narrow">
                        <header class="nb-top">
                            <span class="nb-brand">NeuroFocus</span>
                            ${themeToggleHTML(t)}
                        </header>
                        <h1 class="nb-title">${esc(t('labres_none_title'))}</h1>
                        <p class="nb-lead">${esc(t('labres_none'))}</p>
                        <div class="nb-actions">
                            <button type="button" class="nb-btn nb-btn-primary" data-lab-again>${rollLabel(esc(t('home_start_test')))}</button>
                            <button type="button" class="nb-btn" data-lab-home>${esc(t('back_home'))}</button>
                        </div>
                    </section>
                </main>`;
        }
        activeLabels = session.variable ? labelsFor(session) : null;
        if (isStudySession(session)) return renderStudyPage(session, state);
        const [first, second] = conditionsForOrder(session.order);
            return `
            <main class="page page-lab-results nb-page" data-session="${esc(session.id)}" data-source="${esc(session.source)}">
                ${backdropHTML()}
                <section class="nb-shell">
                    <header class="nb-top" data-reveal>
                        <span class="nb-brand">NeuroFocus</span>
                        <span class="nb-top-actions">
                            <span class="nb-top-meta nb-mono">${esc(session.user)} · ${esc(formatDate(session.startedAt))}</span>
                            ${themeToggleHTML(t)}
                        </span>
                    </header>

                    <p class="nb-eyebrow" data-reveal>${esc(t('labres_title'))}</p>
                    <h1 class="nb-question" data-reveal style="--d:60ms">${esc(labelsFor(session).question)}</h1>
                    <p class="nb-verdict" data-verdict="${esc(session.comparison.verdict)}" data-split="150">${esc(buildVerdict(session.comparison))}</p>
                    <p class="nb-fine nb-note" data-reveal style="--d:500ms">${esc(t('labres_note'))}</p>
                    ${session.comparison.verdict === 'clear' && session.comparison.task.rightGap !== 0
                        ? `<p class="nb-fine">${esc(fill(t('labres_base_note'), { n: session.comparison.task.sameBase }))}</p>`
                        : ''}
                    ${session.dev ? `<p class="nb-rehearsal" data-dev-run>${esc(t('labres_dev_run'))}</p>` : ''}
                ${inputNote(session)}

                    <div class="nb-legend" data-reveal>
                        <span><i class="nb-swatch" data-cond="on"></i>${esc(condName('on'))}</span>
                        <span><i class="nb-swatch" data-cond="off"></i>${esc(condName('off'))}</span>
                    </div>

                    <div class="nb-rows">${renderRows(session)}</div>

                    ${renderAgreement(session.comparison)}

                    <section class="nb-section-head" data-reveal>
                        <p class="nb-eyebrow">${esc(t('labres_figures_title'))}</p>
                        <h2>${esc(t('labres_figures_lead'))}</h2>
                    </section>
                    ${figuresHTML(session, t)}

                    <p class="nb-fine" data-order="${esc(session.order)}">${esc(fill(t('labres_order'), { a: condName(first), b: condName(second) }))}</p>

                    <section class="nb-block" data-reveal>
                        <h2>${esc(t('labres_export_title'))}</h2>
                        <p class="nb-fine">${esc(t('labres_export_lead'))}</p>
                        <div class="nb-actions">
                            <button type="button" class="nb-btn" data-export="summary">${esc(t('labres_export_summary'))}</button>
                            <button type="button" class="nb-btn" data-export="seconds">${esc(t('labres_export_seconds'))}</button>
                            <button type="button" class="nb-btn" data-export="answers">${esc(t('labres_export_trials'))}</button>
                        </div>
                        ${exportExtrasHTML()}
                    </section>

                    <section class="nb-block" data-reveal>
                        <h2>${esc(t('labres_history_title'))}</h2>
                        ${renderHistory(listSessions(state.currentUser), session.id)}
                    </section>

                    <div class="nb-actions nb-actions-end">
                        <button type="button" class="nb-btn nb-btn-primary" data-lab-again>${rollLabel(esc(t('labres_again')))}</button>
                        <button type="button" class="nb-btn" data-lab-home>${rollLabel(esc(t('back_home')))}</button>
                    </div>
                </section>
            </main>`;
    },

    mount({ root, router }) {
        const state = getState();
        document.body.classList.add('nb-body');
        const session = getLastSession(state.currentUser);

        const stopBars = animateIn(root);
        const stopReveals = startReveals(root);
        const stopFigures = !session
            ? () => {}
            : (isStudySession(session) ? mountStudyFigures(root, session, t) : mountFigures(root, session, t));
        stopAnimation = () => { stopBars(); stopReveals(); stopFigures(); };
        bindThemeToggle(root, () => router.refresh());

        root.querySelectorAll('[data-export]').forEach((button) => {
            button.innerHTML = rollLabel(button.textContent);
            button.addEventListener('click', () => {
                if (!session) return;
                const kind = button.dataset.export;
                // Summary: one row per test of the same kind this account has
                // done (test runs never mix with real tests).
                const pool = () => summaryPool(listSessions(state.currentUser), session);
                if (kind === 'study-summary') {
                    downloadCsv(fileName(session, kind), studySummaryCsv(pool()));
                } else if (kind === 'study-seconds') {
                    downloadCsv(fileName(session, kind), studySecondsCsv(session));
                } else if (kind === 'study-markers') {
                    downloadCsv(fileName(session, kind), studyMarkersCsv(session));
                } else if (kind === 'summary') {
                    downloadCsv(fileName(session, 'summary'), summaryCsv(pool()));
                } else if (kind === 'seconds') {
                    downloadCsv(fileName(session, 'seconds'), secondsCsv(session));
                } else {
                    downloadCsv(fileName(session, 'answers'), trialsCsv(session));
                }
            });
        });

        // PDF / PNG / every CSV at once.
        const stamp = () => (session ? fileName(session, 'results').replace(/\.csv$/, '') : 'neurofocus_results');
        root.querySelector('[data-export-pdf]')?.addEventListener('click', () => printPdf());
        root.querySelector('[data-export-png]')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
                await savePng(root.querySelector('.nb-shell'), `${stamp()}.png`);
            } catch (error) {
                console.warn('PNG export failed', error);
                window.alert(t('labres_export_png_failed'));
            }
            btn.disabled = false;
        });
        root.querySelector('[data-export-all]')?.addEventListener('click', () => {
            const buttons = Array.from(root.querySelectorAll('[data-export]'));
            buttons.forEach((b, i) => setTimeout(() => b.click(), i * 450));
        });
        // Each figure can be saved on its own as a PNG.
        root.querySelectorAll('.nb-figure').forEach((fig, i) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nb-link nb-figure-png';
            btn.dataset.noPng = '';
            btn.textContent = t('labres_export_figure_png');
            btn.addEventListener('click', async () => {
                try { await savePng(fig, `${stamp()}_fig${i + 1}.png`); } catch (error) { console.warn('PNG export failed', error); }
            });
            fig.appendChild(btn);
        });

        root.querySelector('[data-lab-again]')?.addEventListener('click', () => {
            setState({
                testMode: 'lab',
                setupStep: 'mode',
                difficulty: 'lab',
                inputMode: 'idle',
                cameraConsent: 'unknown',
                focusSource: 'simulation-fallback'
            });
            router.navigate('setup');
        });

        root.querySelector('[data-lab-home]')?.addEventListener('click', () => {
            resetFlowState();
            router.navigate('home');
        });
    },

    unmount() {
        stopAnimation();
        document.body.classList.remove('nb-body');
    }
};
