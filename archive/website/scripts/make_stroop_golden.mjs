// Golden copy of the colour-word (Stroop) test output.
//
// Builds two fixed, made-up Stroop test records the same way
// labController.runFull() does, and writes them plus the three CSV files the
// results page offers into scripts/fixtures/. scripts/test_lab.mjs compares
// fresh output against these files byte for byte, so any change to the
// Stroop record or its CSV files shows up as a failing test.
//
// Written once, BEFORE the continuous (study) measurement was added:
//   node scripts/make_stroop_golden.mjs
// Re-run it only when a change to the Stroop output is intended.
import fs from 'node:fs';
import path from 'node:path';
import { buildStroopBank, STROOP_INKS, STROOP_SEED, STROOP_LIMIT_MS } from '../pages/lab/stroopBank.js';
import {
    LAB_RULES, BAND_NAMES, bandIndex, isGoodSecond, summarizeTrials, summarizeSeconds,
    compareConditions, conditionsForOrder
} from '../pages/lab/labAnalysis.js';
import { summaryCsv, secondsCsv, trialsCsv, fileName } from '../pages/lab/labCsv.js';

export const FIXTURE_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'fixtures');

// Small seeded random number generator (mulberry32): same numbers every run.
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function buildGoldenRecord({ seed, id, user, source, order, startedAt, finishedAt }) {
    const rand = rng(seed);
    const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
    const seconds = [];
    const trials = [];
    let globalSec = 0;
    const segSec = LAB_RULES.segmentSec;

    const pushStage = (phase, cond, count) => {
        for (let i = 1; i <= count; i += 1) {
            const signal = source === 'eeg' ? int(40, 100) : null;
            const score = int(20, 95);
            const bands = source === 'eeg'
                ? Object.fromEntries(BAND_NAMES.map((name) => [name, int(1000, 900000)]))
                : null;
            const sample = { source, score, signal, fresh: rand() > 0.03, hasFace: true };
            globalSec += 1;
            seconds.push({
                sec: globalSec,
                phase,
                cond: cond || '',
                phaseSec: i,
                score,
                focus: score,
                signal,
                good: isGoodSecond(sample),
                bands,
                index: source === 'eeg' ? bandIndex(bands) : null
            });
        }
    };

    const answerStage = (phase, cond, bank, count) => {
        let atSec = 0.4;
        for (let seq = 1; seq <= count; seq += 1) {
            const question = bank[(seq - 1) % bank.length];
            const timeout = rand() < 0.04;
            const right = !timeout && rand() < 0.9;
            const inkIndex = right ? question.ink : (question.ink + 1) % STROOP_INKS.length;
            const rtMs = timeout ? STROOP_LIMIT_MS : int(420, 1500);
            trials.push({
                phase,
                cond,
                seq,
                no: question.no,
                lap: Math.floor((seq - 1) / bank.length),
                word: STROOP_INKS[question.word].id,
                ink: STROOP_INKS[question.ink].id,
                congruent: question.congruent,
                response: timeout ? '' : STROOP_INKS[inkIndex].id,
                correct: !timeout && inkIndex === question.ink,
                rtMs,
                timeout,
                atSec: Math.round(atSec * 10) / 10
            });
            atSec += rtMs / 1000 + 0.3;
        }
    };

    const bank = buildStroopBank(STROOP_SEED);
    const [first, second] = conditionsForOrder(order);
    pushStage('practice', '', LAB_RULES.practiceSec);
    answerStage('practice', '', bank.slice(0, 24), 12);
    pushStage('rest', '', LAB_RULES.restSec);
    pushStage('test', first, segSec);
    answerStage('test', first, bank, int(45, 60));
    pushStage('switch', '', LAB_RULES.switchSec);
    pushStage('test', second, segSec);
    answerStage('test', second, bank, int(45, 60));

    const ratings = { [first]: int(3, 8), [second]: int(3, 8) };
    const build = (cond) => {
        const condTrials = trials.filter((tr) => tr.phase === 'test' && tr.cond === cond);
        return {
            position: cond === first ? 1 : 2,
            task: summarizeTrials(condTrials),
            signal: summarizeSeconds(seconds.filter((r) => r.phase === 'test' && r.cond === cond), segSec),
            rating: ratings[cond],
            wrapped: condTrials.some((tr) => tr.lap > 0)
        };
    };
    const conditions = { on: build('on'), off: build('off') };
    return {
        id,
        version: 1,
        user,
        startedAt,
        finishedAt,
        source,
        order,
        seed: STROOP_SEED,
        limitMs: STROOP_LIMIT_MS,
        lang: 'hk',
        fast: false,
        segmentSec: segSec,
        conditions,
        rest: summarizeSeconds(seconds.filter((r) => r.phase === 'rest'), LAB_RULES.restSec),
        comparison: compareConditions(conditions.on, conditions.off),
        seconds,
        trials
    };
}

export function goldenRecords() {
    return [
        buildGoldenRecord({
            seed: 42, id: 'lab_golden_eeg', user: 'golden 01/張', source: 'eeg', order: 'off-first',
            startedAt: '2026-11-20T04:05:00.000Z', finishedAt: '2026-11-20T04:10:12.000Z'
        }),
        buildGoldenRecord({
            seed: 7, id: 'lab_golden_demo', user: 'golden 01/張', source: 'demo', order: 'on-first',
            startedAt: '2026-11-21T09:30:00.000Z', finishedAt: '2026-11-21T09:35:20.000Z'
        })
    ];
}

// The three files exactly as the results page builds them for the first
// record (summary covers every test of the account).
export function goldenOutputs(records) {
    const [eeg, demo] = records;
    return {
        'stroop_golden_summary.csv': summaryCsv(records),
        'stroop_golden_seconds.csv': secondsCsv(eeg),
        'stroop_golden_answers.csv': trialsCsv(eeg),
        'stroop_golden_seconds_demo.csv': secondsCsv(demo),
        'stroop_golden_names.json': JSON.stringify({
            eeg: ['summary', 'seconds', 'answers'].map((kind) => fileName(eeg, kind)),
            demo: ['summary', 'seconds', 'answers'].map((kind) => fileName(demo, kind)),
            camera: fileName({ ...eeg, source: 'camera' }, 'answers')
        }, null, 2) + '\n'
    };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    // File names carry local time; pin the zone so the golden copy is the same anywhere.
    process.env.TZ = 'UTC';
    fs.mkdirSync(FIXTURE_DIR, { recursive: true });
    const records = goldenRecords();
    fs.writeFileSync(path.join(FIXTURE_DIR, 'stroop_golden_records.json'), JSON.stringify(records, null, 1) + '\n');
    const outputs = goldenOutputs(records);
    Object.entries(outputs).forEach(([name, text]) => fs.writeFileSync(path.join(FIXTURE_DIR, name), text));
    console.log(`wrote ${Object.keys(outputs).length + 1} files to ${FIXTURE_DIR}`);
}
