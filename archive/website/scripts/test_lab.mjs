// Logic tests for the experiment mode. No browser needed.
//   node scripts/test_lab.mjs
import assert from 'node:assert/strict';
import {
    buildStroopBank, STROOP_INKS, STROOP_SEED, PRACTICE_SEED, STROOP_BANK_SIZE, STROOP_BLOCK_SIZE
} from '../pages/lab/stroopBank.js';
import {
    LAB_RULES, bandIndex, isGoodSecond, summarizeTrials, summarizeSeconds,
    compareConditions, summarizeQuick, buildOrderBlock, conditionsForOrder
} from '../pages/lab/labAnalysis.js';

let passed = 0;
function test(name, fn) {
    fn();
    passed += 1;
    console.log(`ok  ${name}`);
}

// ---------- question bank ----------
test('bank: 120 questions, numbered from 1', () => {
    const bank = buildStroopBank();
    assert.equal(bank.length, STROOP_BANK_SIZE);
    bank.forEach((q, i) => assert.equal(q.no, i + 1));
});

test('bank: same seed gives the identical bank every time', () => {
    assert.deepEqual(buildStroopBank(STROOP_SEED), buildStroopBank(STROOP_SEED));
});

test('bank: practice set differs from the scored set', () => {
    const a = buildStroopBank(STROOP_SEED, 24).map((q) => `${q.word}${q.ink}`).join('');
    const b = buildStroopBank(PRACTICE_SEED, 24).map((q) => `${q.word}${q.ink}`).join('');
    assert.notEqual(a, b);
});

test('bank: half match, half mismatch, 4 inks used equally', () => {
    const bank = buildStroopBank();
    assert.equal(bank.filter((q) => q.congruent).length, 60);
    assert.equal(bank.filter((q) => !q.congruent).length, 60);
    for (let ink = 0; ink < STROOP_INKS.length; ink += 1) {
        assert.equal(bank.filter((q) => q.ink === ink).length, 30);
        assert.equal(bank.filter((q) => q.ink === ink && q.congruent).length, 15);
    }
    bank.forEach((q) => assert.equal(q.congruent, q.word === q.ink));
});

test('bank: every block of 24 is balanced on its own', () => {
    const bank = buildStroopBank();
    for (let start = 0; start < bank.length; start += STROOP_BLOCK_SIZE) {
        const block = bank.slice(start, start + STROOP_BLOCK_SIZE);
        assert.equal(block.filter((q) => q.congruent).length, 12);
        for (let ink = 0; ink < 4; ink += 1) assert.equal(block.filter((q) => q.ink === ink).length, 6);
    }
});

test('bank: no immediate repeat, no ink three times in a row', () => {
    const bank = buildStroopBank();
    for (let i = 1; i < bank.length; i += 1) {
        assert.ok(!(bank[i].word === bank[i - 1].word && bank[i].ink === bank[i - 1].ink), `repeat at ${i}`);
        if (i >= 2) assert.ok(!(bank[i].ink === bank[i - 1].ink && bank[i].ink === bank[i - 2].ink), `run at ${i}`);
    }
});

// ---------- per-second signal ----------
test('band index = (lowBeta + highBeta) / (theta + lowAlpha + highAlpha)', () => {
    const bands = { delta: 9, theta: 100, lowAlpha: 50, highAlpha: 50, lowBeta: 60, highBeta: 40, lowGamma: 1, midGamma: 1 };
    assert.equal(bandIndex(bands), 0.5);
    assert.equal(bandIndex(null), null);
    assert.equal(bandIndex({ ...bands, theta: 0, lowAlpha: 0, highAlpha: 0 }), null);
});

test('good second: headset needs signal >= 70, a real score and a fresh packet', () => {
    const base = { source: 'eeg', fresh: true, signal: 80, score: 55 };
    assert.equal(isGoodSecond(base), true);
    assert.equal(isGoodSecond({ ...base, signal: 69 }), false);
    assert.equal(isGoodSecond({ ...base, signal: 70 }), true);
    assert.equal(isGoodSecond({ ...base, score: 0 }), false);
    assert.equal(isGoodSecond({ ...base, fresh: false }), false);
    assert.equal(isGoodSecond({ source: 'camera', hasFace: false }), false);
    assert.equal(isGoodSecond({ source: 'camera', hasFace: true }), true);
    assert.equal(isGoodSecond({ source: 'demo' }), true);
});

const row = (good, score, index = null) => ({ good, score, index });

test('seconds: only good seconds are averaged', () => {
    const rows = [...Array(70).fill(row(true, 60, 0.5)), ...Array(20).fill(row(false, 0, 9))];
    const s = summarizeSeconds(rows);
    assert.equal(s.goodSeconds, 70);
    assert.equal(s.valid, true);
    assert.equal(s.focusMean, 60);
    assert.equal(s.indexMean, 0.5);
});

test('seconds: 59 good seconds of 90 is not enough, 60 is', () => {
    const make = (n) => [...Array(n).fill(row(true, 50)), ...Array(90 - n).fill(row(false, 0))];
    assert.equal(summarizeSeconds(make(59)).valid, false);
    assert.equal(summarizeSeconds(make(60)).valid, true);
    assert.equal(summarizeSeconds(make(60)).neededSeconds, LAB_RULES.minGoodSec);
});

// ---------- answers ----------
const trial = (correct, rtMs, congruent = true, timeout = false) => ({ correct, rtMs, congruent, timeout });

test('answers: accuracy over all, speed over correct answers only', () => {
    const s = summarizeTrials([
        trial(true, 600), trial(true, 800), trial(false, 300), trial(false, 2000, false, true)
    ]);
    assert.equal(s.answered, 4);
    assert.equal(s.correct, 2);
    assert.equal(s.timeouts, 1);
    assert.equal(s.accuracyPct, 50);
    assert.equal(s.meanRtMs, 700);
});

test('answers: interference = mismatch speed minus match speed', () => {
    const s = summarizeTrials([trial(true, 600, true), trial(true, 760, false)]);
    assert.equal(s.interferenceMs, 160);
});

// ---------- comparison ----------
function cond({ acc = 90, correct = 54, answered = 60, rt = 800, focus = 55, valid = true, index = 0.5, rating = 6 } = {}) {
    return {
        task: { accuracyPct: acc, correct, answered, meanRtMs: rt },
        signal: { valid, focusMean: focus, indexMean: index },
        rating
    };
}

test('compare: under both thresholds -> "about the same"', () => {
    const c = compareConditions(cond(), cond({ acc: 94, rt: 760 }));   // +4pp, 5% faster
    assert.equal(c.verdict, 'same');
    assert.equal(c.task.dir, 0);
});

test('compare: accuracy gap of exactly 5 points is a clear gap', () => {
    const c = compareConditions(cond({ acc: 90 }), cond({ acc: 95 }));
    assert.equal(c.verdict, 'clear');
    assert.equal(c.task.dir, 1);
});

test('compare: 8% faster alone is a clear gap', () => {
    const c = compareConditions(cond({ rt: 1000 }), cond({ rt: 920 }));
    assert.equal(c.task.rtGapPct, 8);
    assert.equal(c.verdict, 'clear');
    assert.equal(c.task.dir, 1);
});

test('compare: worse with the phone away is reported as worse', () => {
    const c = compareConditions(cond({ acc: 95, rt: 800 }), cond({ acc: 85, rt: 900 }));
    assert.equal(c.verdict, 'clear');
    assert.equal(c.task.dir, -1);
});

test('compare: more right but slower is a trade-off, direction 0', () => {
    const c = compareConditions(cond({ acc: 85, rt: 800 }), cond({ acc: 95, rt: 900 }));
    assert.equal(c.verdict, 'clear');
    assert.equal(c.task.tradeOff, true);
    assert.equal(c.task.dir, 0);
});

test('compare: all three agree', () => {
    const c = compareConditions(cond({ acc: 85, focus: 50, rating: 5 }), cond({ acc: 95, focus: 60, rating: 7 }));
    assert.deepEqual([c.task.dir, c.signal.dir, c.rating.dir], [1, 1, 1]);
    assert.equal(c.agree, true);
    assert.equal(c.compared, 3);
});

test('compare: three "no difference" results also agree', () => {
    const c = compareConditions(cond(), cond());
    assert.equal(c.agree, true);
});

test('compare: disagreement is reported', () => {
    const c = compareConditions(cond({ acc: 85, focus: 60, rating: 5 }), cond({ acc: 95, focus: 50, rating: 7 }));
    assert.equal(c.signal.dir, -1);
    assert.equal(c.agree, false);
});

test('compare: weak signal -> brainwaves not counted, other two still compared', () => {
    const c = compareConditions(cond({ acc: 85, rating: 5, valid: false }), cond({ acc: 95, rating: 7 }));
    assert.equal(c.signal.valid, false);
    assert.equal(c.signal.dir, null);
    assert.equal(c.compared, 2);
    assert.equal(c.agree, true);
});

test('compare: "more right" is counted over the same number of questions', () => {
    // Away: slower, so fewer answers and fewer correct in total (58 < 60),
    // but clearly more accurate (93.5% vs 85.7%). The sentence must say MORE.
    const c = compareConditions(
        cond({ acc: 85.7, correct: 60, answered: 70, rt: 800 }),
        cond({ acc: 93.5, correct: 58, answered: 62, rt: 900 })
    );
    assert.equal(c.task.correctGap, -2);
    assert.equal(c.task.sameBase, 62);
    assert.equal(c.task.rightGap, 5);          // 7.8 points of 62 questions
    assert.equal(Math.sign(c.task.rightGap), Math.sign(c.task.accGapPP));
});

// ---------- quick try-out ----------
test('quick: a 10-point drop counts, a 9-point drop does not', () => {
    const seg = (score) => Array(20).fill(row(true, score));
    assert.equal(summarizeQuick(seg(70), seg(60)).verdict, 'dropped');
    assert.equal(summarizeQuick(seg(70), seg(61)).verdict, 'same');
    assert.equal(summarizeQuick(seg(60), seg(70)).verdict, 'same');
});

// ---------- order ----------
test('order: every block of four has two of each', () => {
    for (let run = 0; run < 200; run += 1) {
        const block = buildOrderBlock((n) => Math.floor(Math.random() * n));
        assert.equal(block.length, 4);
        assert.equal(block.filter((o) => o === 'on-first').length, 2);
    }
    assert.deepEqual(conditionsForOrder('on-first'), ['on', 'off']);
    assert.deepEqual(conditionsForOrder('off-first'), ['off', 'on']);
});

console.log(`\n${passed} tests passed`);

// ---------- CSV files ----------
{
    const csv = await import('../pages/lab/labCsv.js');
    const session = {
        id: 'lab_test', user: 'tester 01/張', startedAt: '2026-11-20T04:05:00.000Z', source: 'eeg', order: 'off-first',
        seed: 1, limitMs: 2000,
        rest: { focusMean: 50, indexMean: 0.4, goodSeconds: 30 },
        conditions: {
            on: { position: 2, rating: 5, task: summarizeTrials([trial(true, 600), trial(false, 700, false)]), signal: summarizeSeconds([row(true, 50, 0.5)], 1) },
            off: { position: 1, rating: 7, task: summarizeTrials([trial(true, 500), trial(true, 650, false)]), signal: summarizeSeconds([row(true, 60, 0.6)], 1) }
        },
        seconds: [{ sec: 1, phase: 'test', cond: 'on', phaseSec: 1, score: 50, signal: 90, good: true, bands: { delta: 1, theta: 2, lowAlpha: 3, highAlpha: 4, lowBeta: 5, highBeta: 6, lowGamma: 7, midGamma: 8 }, index: 11 / 9 }],
        trials: [{ phase: 'test', cond: 'on', seq: 1, no: 1, word: 'red', ink: 'blue', congruent: false, response: 'blue', correct: true, rtMs: 612, timeout: false, atSec: 0.7 }]
    };
    session.comparison = compareConditions(session.conditions.on, session.conditions.off);

    test('csv: summary has one row per test and every column filled in order', () => {
        const lines = csv.summaryCsv([session, session]).trim().split('\r\n');
        assert.equal(lines.length, 3);
        assert.equal(lines[0].split(',').length, csv.SUMMARY_HEADER.length);
        assert.equal(lines[1].split(',').length, csv.SUMMARY_HEADER.length);
        assert.ok(lines[0].startsWith('user,test_id,started_at,input_source,order'));
    });

    test('csv: per-second file has second, phase, focus score, signal, 8 bands and our index', () => {
        assert.deepEqual(csv.SECONDS_HEADER, [
            'second', 'phase', 'condition', 'phase_second', 'focus_score', 'signal', 'signal_good',
            'delta', 'theta', 'lowAlpha', 'highAlpha', 'lowBeta', 'highBeta', 'lowGamma', 'midGamma', 'own_index'
        ]);
        const lines = csv.secondsCsv(session).trim().split('\r\n');
        assert.equal(lines[1], '1,test,on,1,50,90,1,1,2,3,4,5,6,7,8,1.2222');
    });

    test('csv: per-answer file has question number, type, correct and reaction time', () => {
        const lines = csv.trialsCsv(session).trim().split('\r\n');
        assert.equal(lines[1], 'test,on,1,1,red,blue,mismatch,blue,1,612,0,0.7');
    });

    test('csv: file name uses the user name only, made safe, with a rehearsal tag', () => {
        const name = csv.fileName(session, 'summary');
        assert.match(name, /^neurofocus_tester_01_張_\d{8}-\d{4}_summary\.csv$/);
        assert.match(csv.fileName({ ...session, source: 'demo' }, 'seconds'), /_seconds_DEMO\.csv$/);
        assert.match(csv.fileName({ ...session, source: 'camera' }, 'answers'), /_answers_CAMERA\.csv$/);
        assert.ok(!name.includes('@'));
    });
}

// ---------- golden copy: the colour-word test output must never change ----------
// scripts/fixtures/ was written by scripts/make_stroop_golden.mjs BEFORE the
// continuous (study) measurement existed. Same records, same files, byte for byte.
{
    process.env.TZ = 'UTC';
    const fs = await import('node:fs');
    const path = await import('node:path');
    const golden = await import('./make_stroop_golden.mjs');
    const dir = golden.FIXTURE_DIR;
    const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
    const stored = JSON.parse(read('stroop_golden_records.json'));

    test('golden: the Stroop record is built exactly as before', () => {
        assert.deepEqual(JSON.parse(JSON.stringify(golden.goldenRecords())), stored);
    });

    test('golden: the three Stroop CSV files and their names are unchanged', () => {
        const outputs = golden.goldenOutputs(stored);
        Object.entries(outputs).forEach(([name, text]) => assert.equal(text, read(name), name));
    });
}
// ---------- continuous measurement (studying) ----------
{
    const A = await import('../pages/lab/labAnalysis.js');
    const csv = await import('../pages/lab/labCsv.js');
    const store = await import('../pages/lab/labStore.js');

    test('study: 15 minutes need 600 good seconds (two thirds), 599 is not enough', () => {
        const mk = (good) => Array.from({ length: 900 }, (_, i) => ({ good: i < good, score: 50, index: null }));
        assert.equal(A.summarizeSeconds(mk(600), 900).neededSeconds, 600);
        assert.equal(A.summarizeSeconds(mk(600), 900).valid, true);
        assert.equal(A.summarizeSeconds(mk(599), 900).valid, false);
    });

    const bands = { delta: 1, theta: 2, lowAlpha: 3, highAlpha: 4, lowBeta: 5, highBeta: 6, lowGamma: 7, midGamma: 8 };
    const packetsEvery = (fromMs, toMs, stepMs, extra = {}) => {
        const out = [];
        for (let t = fromMs; t < toMs; t += stepMs) out.push({ t, score: 60, signal: 95, bands, ...extra });
        return out;
    };

    test('study: rows come from packet times, so a 90 s hidden window loses nothing', () => {
        // Packets every second for 120 s; the page was hidden from 10 s to 100 s.
        const packets = packetsEvery(1000 + 300, 1000 + 120000, 1000);
        const rows = A.rowsFromPackets(packets, 1000, 0, 120, [[1000 + 10000, 1000 + 100000]]);
        assert.equal(rows.length, 120);
        assert.equal(rows.filter((r) => r.good).length, 120);
        assert.equal(rows.filter((r) => r.hidden).length, 90);
        assert.equal(rows[5].index, 11 / 9);
    });

    test('study: no packet for 3 s -> those seconds are not good; nothing is made up', () => {
        const packets = [...packetsEvery(300, 5000, 1000), ...packetsEvery(9300, 12000, 1000)];
        const rows = A.rowsFromPackets(packets, 0, 0, 12, []);
        // Packets at 0.3 ... 4.3 s, then 9.3 ... 11.3 s. A second counts while
        // the newest packet is under 2.5 s old at its end.
        assert.equal(rows.map((r) => (r.good ? 1 : 0)).join(''), '111111000111');
        assert.equal(rows[8].good, false);   // last packet 4.3 s, second 8 ends at 9 s: 4.7 s old
        assert.equal(rows[10].good, true);
        assert.equal(A.rowsFromPackets([], 0, 0, 3, []).every((r) => r.score === null && !r.good), true);
    });

    test('study: weak contact in packets -> not good', () => {
        const rows = A.rowsFromPackets(packetsEvery(100, 3000, 1000, { signal: 50 }), 0, 0, 3, []);
        assert.equal(rows.every((r) => !r.good && r.signal === 50), true);
    });

    test('study: one-minute means skip a minute with under half good seconds', () => {
        const rows = Array.from({ length: 180 }, (_, i) => ({ phaseSec: i + 1, score: 40 + Math.floor(i / 60) * 10, good: i < 60 || i >= 120 || i % 3 === 0 }));
        const m = A.minuteMeans(rows, 60);
        assert.deepEqual(m.map((x) => x.mean), [40, null, 60]);
        assert.deepEqual(m.map((x) => x.good), [60, 20, 60]);
    });

    test('study: compare uses brainwaves and self-rating only', () => {
        const cond = (focus, rating, valid = true) => ({ signal: { valid, focusMean: focus, indexMean: 0.5 }, rating });
        const clear = A.compareContinuous(cond(50, 5), cond(58, 7));
        assert.equal(clear.task, null);
        assert.equal(clear.verdict, 'clear');
        assert.equal(clear.signal.focusGap, 8);
        assert.equal(clear.compared, 2);
        assert.equal(clear.agree, true);
        assert.equal(A.compareContinuous(cond(50, 5), cond(53, 5)).verdict, 'same');
        const weak = A.compareContinuous(cond(50, 5, false), cond(60, 8));
        assert.equal(weak.verdict, 'signal-invalid');
        assert.equal(weak.compared, 1);
        assert.equal(weak.agree, false);
    });

    const studySession = {
        id: 'lab_study', measure: 'continuous', user: 'tester01', startedAt: '2026-11-29T02:00:00.000Z', source: 'eeg', order: 'on-first',
        segmentSec: 900, switchSec: 300, fast: false,
        rest: { focusMean: 50, indexMean: 0.4, goodSeconds: 30 },
        conditions: {
            on: { position: 1, rating: 5, task: null, signal: A.summarizeSeconds([], 900) },
            off: { position: 2, rating: 7, task: null, signal: A.summarizeSeconds([], 900) }
        },
        seconds: [{ sec: 31, phase: 'test', cond: 'on', phaseSec: 1, score: 50, signal: 90, good: true, bands, index: 11 / 9, hidden: true, backfilled: false }],
        markers: [{ no: 1, sec: 31, phase: 'test', cond: 'on', phaseSec: 1, atIso: '2026-11-29T02:01:00.000Z', label: 'looked_at_phone' },
            { no: 2, sec: 31, phase: 'test', cond: 'on', phaseSec: 1, atIso: '2026-11-29T02:05:00.000Z', label: 'resumed', gapSec: 42 }],
        recovered: [{ step: 'cond1', gapSec: 42 }]
    };
    studySession.comparison = A.compareContinuous(studySession.conditions.on, studySession.conditions.off);

    test('study csv: three files with their own columns', () => {
        const sum = csv.studySummaryCsv([studySession]).trim().split('\r\n');
        assert.equal(sum[0].split(',').length, csv.STUDY_SUMMARY_HEADER.length);
        assert.equal(sum[1].split(',').length, csv.STUDY_SUMMARY_HEADER.length);
        assert.ok(sum[0].includes('phone_put_away_focus_mean'));
        const secs = csv.studySecondsCsv(studySession).trim().split('\r\n');
        assert.equal(secs[0], [...csv.SECONDS_HEADER, 'page_hidden', 'backfilled', 'markers'].join(','));
        assert.equal(secs[1], '31,test,on,1,50,90,1,1,2,3,4,5,6,7,8,1.2222,1,0,looked_at_phone;resumed');
        const marks = csv.studyMarkersCsv(studySession).trim().split('\r\n');
        assert.equal(marks.length, 3);
        assert.equal(marks[2], '2,31,test,on,1,2026-11-29T02:05:00.000Z,resumed,42');
    });

    test('study csv: test runs are tagged _TEST, given-up tests _PARTIAL', () => {
        assert.match(csv.fileName({ ...studySession, dev: true }, 'study-seconds'), /_study-seconds_TEST\.csv$/);
        assert.match(csv.fileName({ ...studySession, partial: true }, 'study-markers'), /_study-markers_PARTIAL\.csv$/);
        assert.match(csv.fileName(studySession, 'study-summary'), /\d{4}_study-summary\.csv$/);
    });

    test('summary pool: colour-word file never includes study or test-run tests', () => {
        const stroopA = { id: 'a' };
        const stroopDev = { id: 'b', dev: true };
        const study = { id: 'c', measure: 'continuous' };
        const all = [stroopA, study, stroopDev];
        assert.deepEqual(csv.summaryPool(all, stroopA).map((s) => s.id), ['a']);
        assert.deepEqual(csv.summaryPool(all, study).map((s) => s.id), ['c']);
        assert.deepEqual(csv.summaryPool(all, stroopDev).map((s) => s.id), ['b']);
    });

    // A tiny localStorage for the store.
    const mem = new Map();
    globalThis.localStorage = {
        getItem: (k) => (mem.has(k) ? mem.get(k) : null),
        setItem: (k, v) => mem.set(k, String(v)),
        removeItem: (k) => mem.delete(k)
    };

    test('order: study tests balance their own 2:2 queue, apart from colour-word', () => {
        assert.equal(store.orderQueueKey('eeg', 'continuous'), 'eeg:study');
        assert.equal(store.orderQueueKey('eeg', 'stroop'), 'eeg');
        const seen = [];
        for (let i = 0; i < 8; i += 1) {
            const key = store.orderQueueKey('eeg', 'continuous');
            const o = store.peekOrder(key);
            seen.push(o);
            store.commitOrder(key, o);
        }
        assert.equal(seen.slice(0, 4).filter((o) => o === 'on-first').length, 2);
        assert.equal(seen.slice(4).filter((o) => o === 'on-first').length, 2);
        const queues = JSON.parse(mem.get('nf_lab_order_queue_v1'));
        assert.equal(queues.eeg, undefined);   // colour-word queue untouched
    });

    test('order: a test run that never commits leaves the queue as it was', () => {
        const key = store.orderQueueKey('eeg', 'continuous');
        const first = store.peekOrder(key);
        const before = mem.get('nf_lab_order_queue_v1');
        assert.equal(store.peekOrder(key), first);
        assert.equal(store.peekOrder(key), first);
        assert.equal(mem.get('nf_lab_order_queue_v1'), before);
    });

    test('autosave: saved per user, read back, too old or other user ignored, cleared', () => {
        assert.equal(store.saveAutosave({ user: 'u1', step: 'cond1', seconds: [] }), true);
        assert.equal(store.readAutosave('u1').step, 'cond1');
        assert.equal(store.readAutosave('u2'), null);
        const old = JSON.parse(mem.get('nf_lab_autosave_v1'));
        old.savedAt = Date.now() - 25 * 3600 * 1000;
        mem.set('nf_lab_autosave_v1', JSON.stringify(old));
        assert.equal(store.readAutosave('u1'), null);
        store.saveAutosave({ user: 'u1', step: 'rest', seconds: [] });
        store.clearLabData('u1');
        assert.equal(store.readAutosave('u1'), null);
    });
}
console.log(`\n${passed} tests passed (including CSV, golden copy and study measurement)`);

