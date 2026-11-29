// Pure maths for the experiment mode: turn raw logs into the numbers and the
// one-line answer shown on the results page.
//
// No DOM, no storage, no app imports: every rule here can be checked in Node
// (scripts/test_lab.mjs). The wording lives in app/i18n.js; this file only
// returns codes and numbers.
//
// Vocabulary used throughout:
//   'on'  = phone on the desk          'off' = phone out of the room
//   direction  +1 = better with the phone away, -1 = worse, 0 = no clear gap

export const LAB_RULES = {
    segmentSec: 90,          // one scored condition
    practiceSec: 20,
    restSec: 30,
    switchSec: 30,
    quickSegmentSec: 20,
    goodSignal: 70,          // contact quality that counts as "good"
    minGoodSec: 60,          // of 90: fewer than this and brainwaves are not counted
    accuracyGapPP: 5,        // percentage points
    speedGapPct: 8,          // percent of the on-desk reaction time
    focusGap: 5,             // focus-score points
    ratingGap: 1,            // self-rating points
    quickDropGap: 10,        // focus-score points
    // Continuous measurement (studying): defaults for the two settings, and
    // how many good seconds a one-minute average needs before it is drawn.
    studySegmentMin: 15,
    studySwitchMin: 5,
    minuteMinGoodFrac: 0.5,
    packetFreshMs: 2500      // same "fresh packet" rule as runtime.getLabSample()
};

export const BAND_NAMES = ['delta', 'theta', 'lowAlpha', 'highAlpha', 'lowBeta', 'highBeta', 'lowGamma', 'midGamma'];

function mean(values) {
    const list = values.filter((v) => Number.isFinite(v));
    if (!list.length) return null;
    return list.reduce((sum, v) => sum + v, 0) / list.length;
}

function median(values) {
    const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!list.length) return null;
    const mid = Math.floor(list.length / 2);
    return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function round(value, digits = 1) {
    if (!Number.isFinite(value)) return null;
    const f = 10 ** digits;
    return Math.round(value * f) / f;
}

// Our own index: fast activity over slow activity, from the raw bands.
//   (lowBeta + highBeta) / (theta + lowAlpha + highAlpha)
export function bandIndex(bands) {
    if (!bands) return null;
    const beta = Number(bands.lowBeta) + Number(bands.highBeta);
    const slow = Number(bands.theta) + Number(bands.lowAlpha) + Number(bands.highAlpha);
    if (!Number.isFinite(beta) || !Number.isFinite(slow) || slow <= 0) return null;
    return beta / slow;
}

// Is this one-second reading good enough to count?
//   headset: fresh packet, contact >= 70 and a real (non-zero) focus score
//   camera:  a face is in view            demo: always
export function isGoodSecond(sample) {
    if (!sample) return false;
    if (sample.source === 'eeg') {
        return Boolean(sample.fresh) && Number(sample.signal) >= LAB_RULES.goodSignal && Number(sample.score) > 0;
    }
    if (sample.source === 'camera') return sample.hasFace !== false;
    return true;
}

// Answers for one condition -> accuracy and speed.
// Reaction time uses correct answers only (a fast wrong guess is not "quick
// thinking"); a timed-out question counts as wrong and has no reaction time.
export function summarizeTrials(trials = []) {
    const answered = trials.length;
    const correct = trials.filter((t) => t.correct).length;
    const timeouts = trials.filter((t) => t.timeout).length;
    const rt = (list) => mean(list.filter((t) => t.correct && !t.timeout).map((t) => t.rtMs));
    const part = (flag) => {
        const list = trials.filter((t) => t.congruent === flag);
        return {
            answered: list.length,
            correct: list.filter((t) => t.correct).length,
            accuracyPct: list.length ? round((list.filter((t) => t.correct).length / list.length) * 100, 1) : null,
            meanRtMs: round(rt(list), 0)
        };
    };
    const match = part(true);
    const mismatch = part(false);
    return {
        answered,
        correct,
        timeouts,
        accuracyPct: answered ? round((correct / answered) * 100, 1) : null,
        meanRtMs: round(rt(trials), 0),
        match,
        mismatch,
        // Classic interference cost: how much slower the mismatching words are.
        interferenceMs: match.meanRtMs !== null && mismatch.meanRtMs !== null
            ? mismatch.meanRtMs - match.meanRtMs
            : null
    };
}

// One-second rows for one condition -> focus score and band index.
// Only good seconds are averaged. Fewer than minGoodSec good seconds and the
// brainwave result is marked not valid (the task and self-rating still stand).
export function summarizeSeconds(rows = [], segmentSec = LAB_RULES.segmentSec) {
    const good = rows.filter((r) => r.good);
    const indexValues = good.map((r) => r.index);
    const needed = Math.round((LAB_RULES.minGoodSec / LAB_RULES.segmentSec) * segmentSec);
    return {
        seconds: rows.length,
        goodSeconds: good.length,
        neededSeconds: needed,
        valid: good.length >= needed,
        focusMean: round(mean(good.map((r) => r.score)), 1),
        indexMean: round(mean(indexValues), 3),
        indexMedian: round(median(indexValues), 3),
        hasBands: indexValues.some((v) => Number.isFinite(v))
    };
}

function sign(value, gap) {
    if (!Number.isFinite(value)) return 0;
    if (value >= gap) return 1;
    if (value <= -gap) return -1;
    return 0;
}

// Compare the two conditions. `on` / `off` are { task, signal, rating }.
export function compareConditions(on, off) {
    // --- 1. Task performance -------------------------------------------------
    const accGap = (on.task.accuracyPct !== null && off.task.accuracyPct !== null)
        ? round(off.task.accuracyPct - on.task.accuracyPct, 1)
        : null;
    const rtGapMs = (on.task.meanRtMs !== null && off.task.meanRtMs !== null)
        ? on.task.meanRtMs - off.task.meanRtMs          // + = faster with phone away
        : null;
    const rtGapPct = (rtGapMs !== null && on.task.meanRtMs > 0)
        ? round((rtGapMs / on.task.meanRtMs) * 100, 1)
        : null;
    // "How many more did you get right?" The two tests rarely have the same
    // number of answers (a faster run simply reaches more questions), so a raw
    // difference in correct answers can point the opposite way to the accuracy
    // bars. Count it over the same number of questions instead: the number
    // both tests reached. Its sign always matches the accuracy gap.
    const sameBase = Math.min(on.task.answered || 0, off.task.answered || 0);
    const rightGap = accGap === null
        ? 0
        : Math.sign(accGap) * Math.round((Math.abs(accGap) / 100) * sameBase);
    const accDir = sign(accGap, LAB_RULES.accuracyGapPP);
    const rtDir = sign(rtGapPct, LAB_RULES.speedGapPct);
    const clearGap = accDir !== 0 || rtDir !== 0;
    // More right but slower (or the reverse) is a trade-off, not a win.
    const tradeOff = accDir !== 0 && rtDir !== 0 && accDir !== rtDir;
    const taskDir = tradeOff ? 0 : (accDir || rtDir);

    // --- 2. Brainwaves -------------------------------------------------------
    const signalValid = Boolean(on.signal.valid && off.signal.valid
        && on.signal.focusMean !== null && off.signal.focusMean !== null);
    const focusGap = signalValid ? round(off.signal.focusMean - on.signal.focusMean, 1) : null;
    const indexGap = (signalValid && on.signal.indexMean !== null && off.signal.indexMean !== null)
        ? round(off.signal.indexMean - on.signal.indexMean, 3)
        : null;
    const signalDir = signalValid ? sign(focusGap, LAB_RULES.focusGap) : null;

    // --- 3. Self-rating ------------------------------------------------------
    const ratingGap = (Number.isFinite(on.rating) && Number.isFinite(off.rating))
        ? off.rating - on.rating
        : null;
    const ratingDir = ratingGap === null ? null : sign(ratingGap, LAB_RULES.ratingGap);

    // --- Do the three agree? -------------------------------------------------
    const dirs = [taskDir, signalDir, ratingDir].filter((d) => d !== null);
    const agree = dirs.length >= 2 && dirs.every((d) => d === dirs[0]);

    return {
        task: {
            accGapPP: accGap,
            correctGap: off.task.correct - on.task.correct,   // raw difference
            rightGap,                                           // over sameBase questions
            sameBase,
            rtGapMs,
            rtGapPct,
            accDir,
            rtDir,
            clearGap,
            tradeOff,
            dir: taskDir
        },
        signal: { valid: signalValid, focusGap, indexGap, dir: signalDir },
        rating: { gap: ratingGap, dir: ratingDir },
        compared: dirs.length,          // 3, or 2 when brainwaves are not counted
        agree,
        // 'clear' -> the "you got X more right, Y s faster" sentence
        // 'same'  -> the "about the same" sentence
        verdict: clearGap ? 'clear' : 'same'
    };
}

// Quick try-out: did the focus line drop while looking at the phone?
export function summarizeQuick(firstRows = [], secondRows = []) {
    const first = mean(firstRows.filter((r) => r.good).map((r) => r.score));
    const second = mean(secondRows.filter((r) => r.good).map((r) => r.score));
    const usable = first !== null && second !== null;
    const drop = usable ? round(first - second, 1) : null;
    return {
        firstMean: round(first, 1),
        secondMean: round(second, 1),
        drop,
        usable,
        verdict: usable && drop >= LAB_RULES.quickDropGap ? 'dropped' : 'same'
    };
}

// Order of the two conditions, balanced in blocks of four: every four tests
// on one machine contain two of each order, in a shuffled sequence. With only
// four participants a plain coin toss gives an uneven split 5 times in 8.
export function buildOrderBlock(randomInt) {
    const block = ['on-first', 'on-first', 'off-first', 'off-first'];
    for (let i = block.length - 1; i > 0; i -= 1) {
        const j = randomInt(i + 1);
        [block[i], block[j]] = [block[j], block[i]];
    }
    return block;
}

export function conditionsForOrder(order) {
    return order === 'off-first' ? ['off', 'on'] : ['on', 'off'];
}

// =============================================================================
// Continuous measurement (studying)
// =============================================================================
// No questions: each condition is a long stretch of studying, and the only
// measures are the brainwave log and the self-rating.

// Build one row per second from the headset packets the runtime kept, instead
// of reading "the latest value" when a timer fires. A browser window that is
// covered or minimised slows timers down to once a minute, but the packets
// still arrive with their own time, so no second is lost.
//   packets      [{ t, score, signal, bands }] in arrival order (performance.now ms)
//   windowStart  performance.now() when this stretch began
//   from, to     seconds to build, 0-based: second k covers
//                [windowStart + k*1000, windowStart + (k+1)*1000)
//   hiddenSpans  [[startMs, endMs|null], ...] when the page was hidden
export function rowsFromPackets(packets = [], windowStart, from, to, hiddenSpans = []) {
    const rows = [];
    let p = 0;
    let latest = null;
    for (let k = from; k < to; k += 1) {
        const secStart = windowStart + k * 1000;
        const secEnd = secStart + 1000;
        while (p < packets.length && packets[p].t < secEnd) {
            latest = packets[p];
            p += 1;
        }
        const hidden = hiddenSpans.some(([a, b]) => a < secEnd && (b === null || b === undefined || b > secStart));
        if (!latest) {
            rows.push({ score: null, focus: null, signal: null, good: false, bands: null, index: null, hidden });
            continue;
        }
        const score = Number.isFinite(Number(latest.score)) ? Math.round(Number(latest.score)) : null;
        const signal = latest.signal === null || latest.signal === undefined ? null : Math.round(Number(latest.signal));
        const fresh = secEnd - latest.t < LAB_RULES.packetFreshMs;
        const bands = latest.bands && typeof latest.bands === 'object' ? { ...latest.bands } : null;
        rows.push({
            score,
            focus: score,
            signal,
            good: isGoodSecond({ source: 'eeg', fresh, signal, score }),
            bands,
            index: bandIndex(bands),
            hidden
        });
    }
    return rows;
}

// One average per minute of a condition (by the condition's own second
// count). A minute with too few good seconds has no average (mean: null) and
// leaves a gap in the figure rather than a number built on a few seconds.
export function minuteMeans(rows = [], binSec = 60) {
    const size = Math.max(1, Math.round(binSec));
    const bins = [];
    rows.forEach((r, i) => {
        const at = Number.isFinite(r.phaseSec) ? r.phaseSec - 1 : i;
        const b = Math.floor(at / size);
        while (bins.length <= b) bins.push([]);
        bins[b].push(r);
    });
    return bins.map((list, i) => {
        const good = list.filter((r) => r.good && Number.isFinite(r.score));
        const enough = list.length > 0 && good.length >= list.length * LAB_RULES.minuteMinGoodFrac;
        return {
            minute: i + 1,
            mean: enough ? round(mean(good.map((r) => r.score)), 1) : null,
            good: good.length,
            total: list.length
        };
    });
}

// Compare the two study conditions: brainwaves and self-rating only.
// `on` / `off` are { signal, rating }.
export function compareContinuous(on, off) {
    const signalValid = Boolean(on.signal.valid && off.signal.valid
        && on.signal.focusMean !== null && off.signal.focusMean !== null);
    const focusGap = signalValid ? round(off.signal.focusMean - on.signal.focusMean, 1) : null;
    const indexGap = (signalValid && on.signal.indexMean !== null && off.signal.indexMean !== null)
        ? round(off.signal.indexMean - on.signal.indexMean, 3)
        : null;
    const signalDir = signalValid ? sign(focusGap, LAB_RULES.focusGap) : null;
    const ratingGap = (Number.isFinite(on.rating) && Number.isFinite(off.rating))
        ? off.rating - on.rating
        : null;
    const ratingDir = ratingGap === null ? null : sign(ratingGap, LAB_RULES.ratingGap);
    const dirs = [signalDir, ratingDir].filter((d) => d !== null);
    return {
        task: null,
        signal: { valid: signalValid, focusGap, indexGap, dir: signalDir },
        rating: { gap: ratingGap, dir: ratingDir },
        compared: dirs.length,          // 2, or 1 when brainwaves are not counted
        agree: dirs.length >= 2 && dirs.every((d) => d === dirs[0]),
        // 'clear' / 'same' from the focus gap; 'signal-invalid' when the
        // brainwave result does not count and only the self-rating is left.
        verdict: !signalValid ? 'signal-invalid' : (signalDir !== 0 ? 'clear' : 'same')
    };
}
