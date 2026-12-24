import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { Water } from 'three/addons/objects/Water.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { setState, getState } from '../../app/state.js';
import { getCameraFocusScore, getCameraTrackingStatus, stopCameraPreview } from '../../services/focusInputService.js?v=2026-07-28-2';
import { appendSessionSummary, getSessionHistory, getLocalVoyageLog, appendVoyageLog, getCumulativeCloudDistance, appendStudyHistory, getStudyHistory } from '../../services/storageService.js';
import { initVoyage, resetVoyage, updateVoyage, getVoyageStats, getBuoysInWindow, routeXAt, routeYawAt, CHECKPOINT_SPACING, setVoyageVisible } from './voyage.js';
import { getStudyMaterial, STUDY_PAGE_LIMIT_MS, STUDY_PAGE_MIN_MS } from './studyMaterials.js';

// DEMO_MODE exposes booth/dev instrumentation: the raw EEG channels
// (attention / meditation / signal), the FPS + quality-level meter, and the
// EEG_APP.debug hooks that fire gameplay beats on demand.
//
// It is OFF by default so the public site cannot be poked from the console
// (e.g. debug.earnStar()), and ON for the booth machine, enabled either way
// WITHOUT a rebuild:
//   • one-off      -> add ?demo=1 to the URL (?demo=0 turns it back off)
//   • sticky       -> the choice is remembered in localStorage for that machine
// State-level behaviour (dual-axis flow, live breathing feedback) is identical
// in both modes; only the instrumentation is hidden.
const DEMO_MODE = (() => {
    try {
        const flag = new URLSearchParams(window.location.search).get('demo');
        if (flag === '1' || flag === 'true') {
            localStorage.setItem('nf_demo_mode', '1');
            return true;
        }
        if (flag === '0' || flag === 'false') {
            localStorage.removeItem('nf_demo_mode');
            return false;
        }
        return localStorage.getItem('nf_demo_mode') === '1';
    } catch (e) {
        return false;
    }
})();
const MEDITATION_FLOW_THRESHOLD = 50;

// Below this signal quality (bridge scale: 100 = perfect, 0 = off the head)
// the headset's attention output is noise, so the session is treated as having
// no input: focus reads 0 and the timer pauses rather than silently recording a
// "distracted" stretch that was really a slipped sensor.
const EEG_MIN_USABLE_SIGNAL = 30;

// eSense attention arrives once a second and jitters by several points even
// when the wearer is steady. A light exponential smoothing keeps the boat and
// the breathing trigger responsive without reacting to single-sample noise.
const EEG_SMOOTHING = 0.4;
let smoothedAttention = null;

// Latest live EEG channels (Real EEG mode only). meditation/signal stay null
// in Simulation/camera modes so nothing is ever faked.
let latestEEG = { attention: 0, meditation: null, signal: null };
// Experiment mode (TALE 2026): the eight raw band powers the bridge now sends
// with each reading, plus a counter so a reader can tell a fresh packet from a
// repeated one. Nothing in training / challenge / study reads these.
let latestBands = null;
let eegPacketSeq = 0;
// Continuous (study) measurement: every headset reading with its arrival time
// (performance.now), so the experiment can rebuild each second even while the
// window is covered and timers are slowed. Readings arrive about once a
// second, so 600 entries hold about ten minutes. Only the experiment reads it.
const LAB_PACKET_LOG_LIMIT = 600;
const labPacketLog = [];
// Continuous measurement covers the scene with an opaque study screen; while
// it is up there is nothing to draw, so the 3D render is skipped (saves the
// laptop's GPU and keeps its fan quiet). Game logic keeps running.
let labRenderPaused = false;

function renderEegDualAxis() {
    const host = document.getElementById('eeg-dual-axis');
    if (!host) return;
    // Shown whenever a real headset is streaming. This is the dual-axis
    // (attention + meditation) readout that makes Real EEG worth wearing, not
    // developer instrumentation — it used to sit behind DEMO_MODE, so turning
    // that off for the public site also blanked it on the booth machine.
    const inEEG = selectedInputMode === 'eeg' && latestEEG.meditation !== null;
    host.style.display = inEEG ? '' : 'none';
    if (!inEEG) return;
    const focusBar = document.getElementById('eeg-attention-bar');
    const relaxBar = document.getElementById('eeg-meditation-bar');
    if (focusBar) focusBar.style.width = `${Math.max(0, Math.min(100, latestEEG.attention))}%`;
    if (relaxBar) relaxBar.style.width = `${Math.max(0, Math.min(100, latestEEG.meditation))}%`;
    // eSense 0 means "not calculable" rather than a real zero, so show a dash.
    const fmt = (v) => (v > 0 ? String(Math.round(v)) : '--');
    const focusVal = document.getElementById('eeg-attention-value');
    const relaxVal = document.getElementById('eeg-meditation-value');
    if (focusVal) focusVal.textContent = fmt(latestEEG.attention);
    if (relaxVal) relaxVal.textContent = fmt(latestEEG.meditation);
}

function renderSignalChip() {
    const chip = document.getElementById('eeg-signal-chip');
    if (!chip) return;
    if (selectedInputMode !== 'eeg' || latestEEG.signal === null) {
        chip.style.display = 'none';
        return;
    }
    chip.style.display = '';
    const s = latestEEG.signal;
    // eeg_bridge.py already converts ThinkGear's POOR_SIGNAL byte into a
    // quality percentage: 100 = perfect contact, 0 = nothing on the head.
    // This chip used to read it the other way round, so a headset sitting on
    // the table (0%) proudly reported "Good signal".
    let label = langText('未貼到額頭', 'No contact');
    let cls = 'sig-bad';
    if (s >= 70) { label = langText('訊號良好', 'Good signal'); cls = 'sig-good'; }
    else if (s >= EEG_MIN_USABLE_SIGNAL) { label = langText('訊號弱', 'Weak signal'); cls = 'sig-weak'; }
    if (chip.className !== `eeg-signal-chip ${cls}`) chip.className = `eeg-signal-chip ${cls}`;
    chip.textContent = `📶 ${label} ${Math.round(s)}%`;
}

// Live meditation readout inside the breathing overlay (Real EEG mode only) —
// "the headset can see your brain calming down."
function renderBreathingEegFeedback() {
    const host = document.getElementById('breathing-eeg-feedback');
    if (!host) return;
    const show = selectedInputMode === 'eeg' && latestEEG.meditation !== null;
    host.style.display = show ? '' : 'none';
    if (!show) return;
    const bar = document.getElementById('breathing-meditation-bar');
    const label = document.getElementById('breathing-meditation-label');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, latestEEG.meditation))}%`;
    if (label) label.textContent = langText(
        `頭帶見到你慢慢冷靜落嚟（放鬆 ${Math.round(latestEEG.meditation)}）`,
        `The headband can see you calming down (calm ${Math.round(latestEEG.meditation)})`
    );
}

// Live FPS readout (behind DEMO_MODE) so performance is judged by numbers,
// not by feel. Averaged over ~0.5s windows.
let fpsAccumMs = 0;
let fpsFrames = 0;
// One shared 500ms FPS accumulator drives BOTH the on-screen meter (DEMO_MODE)
// and the dynamic-quality controller (always) — no second timer.
function updateFpsMeter(deltaMs) {
    fpsFrames += 1;
    fpsAccumMs += deltaMs;
    if (fpsAccumMs >= 500) {
        const fps = Math.round((fpsFrames * 1000) / fpsAccumMs);
        fpsAccumMs = 0;
        fpsFrames = 0;
        onFpsSample(fps);
        const el = document.getElementById('fps-meter');
        if (!el) return;
        if (!DEMO_MODE) { if (el.style.display !== 'none') el.style.display = 'none'; return; }
        if (el.style.display === 'none') el.style.display = '';
        el.textContent = `${fps} FPS · L${currentQualityLevel}${qualityMode === 'auto' ? ' A' : ''}`;
        el.dataset.tier = fps >= 55 ? 'good' : fps >= 35 ? 'ok' : 'low';
    }
}

// --- Dynamic quality scaling (P1) ---
// A four-rung ladder driven by measured FPS (auto) or pinned by the player
// from the in-game settings panel. Every change lands at a frame boundary
// (applied at the top of animate) and never rebuilds mid-frame.
//   L0 full profile · L1 pixel ratio ×0.75 · L2 + bloom bypassed ·
//   L3 pixel ratio ×0.55 + bloom off + wake/splash density halved.
const QUALITY_PIXEL_SCALE = [1, 0.75, 0.75, 0.55];
let qualityMode = 'auto';        // 'auto' or a pinned rung index 0-3
let currentQualityLevel = 0;
let pendingQualityLevel = null;  // applied at the next frame boundary
let qualityStepCooldownMs = 0;   // max one step per 3s (auto)
let lowFpsWindowMs = 0;          // <45fps persistence
let highFpsWindowMs = 0;         // >55fps persistence
let qualityBloomBypassed = false;
let qualityParticleScale = 1;
let cameraDistanceScale = 1;     // user camera setting: 0.85 near / 1 / 1.2 far

try {
    const storedQuality = localStorage.getItem('quality_mode');
    if (['0', '1', '2', '3'].includes(storedQuality)) qualityMode = Number(storedQuality);
    else qualityMode = 'auto';
    const storedCam = Number(localStorage.getItem('camera_distance_scale'));
    if ([0.85, 1, 1.2].includes(storedCam)) cameraDistanceScale = storedCam;
} catch (e) { /* defaults stand */ }

// Pixel ratio = device profile cap × the active rung's scale. Used everywhere
// the renderer's pixel ratio is (re)set so resizes respect the ladder.
function applyRenderScale() {
    if (!renderer) return;
    renderer.setPixelRatio(getAdaptiveRenderScale() * QUALITY_PIXEL_SCALE[currentQualityLevel]);
}

function applyQualityLevel(level) {
    currentQualityLevel = Math.max(0, Math.min(3, level));
    qualityBloomBypassed = currentQualityLevel >= 2;
    qualityParticleScale = currentQualityLevel >= 3 ? 0.5 : 1;
    if (renderer) {
        applyRenderScale();
        renderer.setSize(window.innerWidth, window.innerHeight);
        if (composer) composer.setSize(window.innerWidth, window.innerHeight);
    }
}

// Asymmetric windows: quick to step DOWN (3s under 45fps), slow to step back
// UP (10s over 55fps), at most one step per 3s — prevents oscillation.
function onFpsSample(fps) {
    if (!isGameActive) return;
    qualityStepCooldownMs = Math.max(0, qualityStepCooldownMs - 500);
    if (qualityMode !== 'auto') return;
    if (fps < 45) { lowFpsWindowMs += 500; highFpsWindowMs = 0; }
    else if (fps > 55) { highFpsWindowMs += 500; lowFpsWindowMs = 0; }
    else { lowFpsWindowMs = 0; highFpsWindowMs = 0; }

    if (qualityStepCooldownMs > 0 || pendingQualityLevel !== null) return;
    if (lowFpsWindowMs >= 3000 && currentQualityLevel < 3) {
        pendingQualityLevel = currentQualityLevel + 1;
    } else if (highFpsWindowMs >= 10000 && currentQualityLevel > 0) {
        pendingQualityLevel = currentQualityLevel - 1;
    }
    if (pendingQualityLevel !== null) {
        qualityStepCooldownMs = 3000;
        lowFpsWindowMs = 0;
        highFpsWindowMs = 0;
    }
}

// Settings-panel API (exported): pin a rung or hand control back to auto.
function setQualityMode(mode) {
    if (mode === 'auto') {
        qualityMode = 'auto';
    } else {
        const level = Math.max(0, Math.min(3, Number(mode)));
        qualityMode = level;
        pendingQualityLevel = level;
    }
    lowFpsWindowMs = 0;
    highFpsWindowMs = 0;
    try { localStorage.setItem('quality_mode', String(qualityMode)); } catch (e) { /* best-effort */ }
}

function setCameraDistanceScale(scale) {
    cameraDistanceScale = [0.85, 1, 1.2].includes(scale) ? scale : 1;
    try { localStorage.setItem('camera_distance_scale', String(cameraDistanceScale)); } catch (e) { /* best-effort */ }
}

// --- Audio volumes (settings panel) ---
// Percent sliders scale the ORIGINAL mix levels (BGM 0.3, answer sounds 0.8,
// chime gain 0.1), so 100% sounds exactly as the game always did.
let bgmVolumePct = 100;
let sfxVolumePct = 100;
try {
    const b = Number(localStorage.getItem('bgm_volume_pct'));
    if (Number.isFinite(b) && b >= 0 && b <= 100) bgmVolumePct = b;
    const s = Number(localStorage.getItem('sfx_volume_pct'));
    if (Number.isFinite(s) && s >= 0 && s <= 100) sfxVolumePct = s;
} catch (e) { /* defaults stand */ }

function applyAudioVolumes() {
    if (typeof SOUNDS === 'undefined' || !SOUNDS) return;
    if (SOUNDS.bgmOcean) SOUNDS.bgmOcean.volume = 0.5 * (bgmVolumePct / 100);
    if (SOUNDS.bgmNature) SOUNDS.bgmNature.volume = 0.3 * (bgmVolumePct / 100);
    if (SOUNDS.correct) SOUNDS.correct.volume = 0.8 * (sfxVolumePct / 100);
    if (SOUNDS.wrong) SOUNDS.wrong.volume = 0.8 * (sfxVolumePct / 100);
    if (SOUNDS.alert) SOUNDS.alert.volume = 0.8 * (sfxVolumePct / 100);
}

function setBgmVolume(pct) {
    bgmVolumePct = Math.max(0, Math.min(100, Number(pct) || 0));
    try { localStorage.setItem('bgm_volume_pct', String(bgmVolumePct)); } catch (e) { /* best-effort */ }
    applyAudioVolumes();
}

function setSfxVolume(pct) {
    sfxVolumePct = Math.max(0, Math.min(100, Number(pct) || 0));
    try { localStorage.setItem('sfx_volume_pct', String(sfxVolumePct)); } catch (e) { /* best-effort */ }
    applyAudioVolumes();
}

// --- Settings pause ---
// While the in-game settings panel is open, the session pauses through the
// SAME shouldPause pipeline as questions/portrait/EEG-loss (timer freezes,
// distance stops, breathing timers hold).
let settingsPauseActive = false;

function setSettingsPause(active) {
    settingsPauseActive = !!active;
}

function getQualitySettings() {
    return {
        mode: qualityMode,
        level: currentQualityLevel,
        cameraScale: cameraDistanceScale,
        bgmVolume: bgmVolumePct,
        sfxVolume: sfxVolumePct
    };
}

// Module handle to the bloom pass so the game loop can escalate it during
// flow state (it is created inside the post-processing setup function).
let bloomPassRef = null;
const BLOOM_BASE_STRENGTH = 0.35;
const BLOOM_FLOW_STRENGTH = 0.7;

// --- Configuration & State ---
const CONFIG = {
    // Questions come from our own serverless proxy (/api/questions.js), which
    // holds the DeepSeek key server-side. No API key is ever read or stored on
    // the client.
    apiUrl: "/api/questions",
    currentLang: "hk",
    currentUser: null,
    difficulty: "easy",
    testMode: "challenge",
    trainingDurationSec: 180,
    studySubject: 'biology',
    studyDepth: 'foundation',
    focusSource: 'simulation-fallback',
    cameraConsent: 'unknown',
    score: 0,
    wrongAnswers: [],
    streak: 0,
    // --- New Stats ---
    gameStartTime: 0,
    gameEndTime: 0,
    totalDistance: 0,
    isPaused: false,
    // --- Constants ---
    MAX_SHIP_SPEED: 130 // km/h
};

const DEFAULT_TRAINING_DURATION_SEC = 180;

let runtimeResultsHandler = null;
// Experiment mode: called once the entry countdown ends and the scene is live.
let runtimeActiveHandler = null;

// Snapshot of the just-finished session, set by renderResults() and read by
// the results-dashboard renderers.
let lastSessionSummary = null;

// --- Results persistence across page refresh ---
// runtime.js is a fresh module instance on every page load, so all in-memory
// session state (CONFIG, trainingAnalytics, lastSessionSummary) is empty after
// a refresh. Without help, refreshing the results page would repaint every
// metric as zero. We therefore write a full snapshot of the finished session to
// localStorage and, when the results page mounts with no live session in
// memory (i.e. after a refresh), rehydrate from that snapshot and repaint the
// last real session instead of zeros.
const LAST_SESSION_SNAPSHOT_KEY = 'last_session_snapshot_v1';
// Marks a machine where Real EEG has been confirmed working (the booth laptop).
const EEG_STATION_KEY = 'nf_eeg_station';
// True once a real game session has run in THIS module instance. Never set by
// snapshot rehydration, so it cleanly distinguishes "live finish" from
// "refreshed into results".
let liveSessionInMemory = false;
// True once this session's summary has been committed to cross-session history
// and the voyage log. Guards against double-counting when the results page is
// re-mounted within the same load (e.g. a language switch re-renders it).
let sessionResultsCommitted = false;
// New-record (🔥) flags are only meaningful on a live finish; a refresh repaint
// leaves them off.
let lastNewRecords = { isNewDist: false, isNewAcc: false, isNewTime: false };

function isTrainingMode() {
    return CONFIG.testMode === 'training';
}

function isChallengeMode() {
    return CONFIG.testMode === 'challenge';
}

// Experiment mode (TALE 2026): 'lab' = full two-condition test, 'quick' = the
// one-minute try-out. The scene and focus pipeline run as usual; the test
// itself (questions, timing, results) is driven by pages/lab/labController.js.
function isLabMode() {
    return CONFIG.testMode === 'lab' || CONFIG.testMode === 'quick';
}

// Study Mode (D3): read material on an open sea (no boat), then quiz. The
// reading phase has no sailing and no question flow; the quiz phase reuses the
// challenge sailing + question HUD with the material's fixed reviewed paper.
function isStudyMode() {
    return CONFIG.testMode === 'study';
}

// Reading phase = boat/route hidden, no questions. Quiz phase = boat sails, the
// fixed paper runs through the normal question flow.
function isStudyReading() {
    return isStudyMode() && studySession != null && studySession.phase === 'reading';
}

function isStudyQuiz() {
    return isStudyMode() && studySession != null && studySession.phase === 'quiz';
}

function shouldUseQuestionFlow() {
    return isChallengeMode() || isStudyQuiz();
}

function getTrainingSessionDurationMs() {
    return Math.max(30, Math.min(1800, Number(CONFIG.trainingDurationSec || DEFAULT_TRAINING_DURATION_SEC))) * 1000;
}

// --- Study Mode reading engine (D3-2) -------------------------------------
// The reader lives in a rounded panel on the RIGHT of the screen. Each page
// gets at most STUDY_PAGE_LIMIT_MS of reading time; the per-page countdown is
// driven off CONFIG.accumulatedPlayTime, which only accrues while the session
// is unpaused — so the settings panel, breathing interventions, portrait
// warnings and camera loss all freeze the page timer through the exact same
// pause pipeline as every other clock in the game.

const STUDY_SUBJECT_LABELS = { biology: { hk: '生物', en: 'Biology' } };
const STUDY_DEPTH_LABELS = {
    foundation: { hk: '基礎', en: 'Foundation' },
    advanced: { hk: '進階', en: 'Advanced' }
};

let studySession = null;
// The finished study session's split report (reading vs quiz), used by the
// results page + CSV export. Survives refresh via the session snapshot.
let lastStudyReport = null;

function studyLabel(map, key) {
    const entry = map[key] || {};
    return entry[CONFIG.currentLang] || entry.hk || String(key || '');
}

function round1(n) {
    return Math.round((Number(n) || 0) * 10) / 10;
}

// Build the reading-vs-quiz split report from the live study session. Reading
// analytics come from the boundary snapshot; quiz analytics are the difference
// between the final counters and that snapshot.
function buildStudyReport() {
    if (!studySession || !studySession.readingSnapshot) return null;
    const rs = studySession.readingSnapshot;
    const readingFocusPct = rs.playTimeMs > 0 ? (rs.focusedTimeMs / rs.playTimeMs) * 100 : 0;
    const readingAvgRecoveryMs = rs.recoveryCount > 0 ? rs.recoverySumMs / rs.recoveryCount : 0;

    const quizFocusedMs = Math.max(0, trainingAnalytics.focusedTimeMs - rs.focusedTimeMs);
    const quizPlayMs = Math.max(0, (CONFIG.accumulatedPlayTime || 0) - rs.playTimeMs);
    const quizFocusPct = quizPlayMs > 0 ? (quizFocusedMs / quizPlayMs) * 100 : 0;
    const quizAnswers = (studySession.quizAnswers || []).map((a) => ({
        index: a.index, ms: a.timeMs, focus: a.focusAtAnswer, correct: a.correct
    }));
    const quizCorrect = quizAnswers.filter((a) => a.correct).length;

    const allSamples = trainingAnalytics.focusSamples || [];
    return {
        subject: CONFIG.studySubject,
        depth: CONFIG.studyDepth,
        student: CONFIG.currentUser || '',
        reading: {
            totalReadMs: rs.totalReadMs,
            focusPct: round1(readingFocusPct),
            distractions: rs.recoveryCount,
            interventions: rs.interventionCount,
            avgRecoveryMs: Math.round(readingAvgRecoveryMs),
            pageTimes: (studySession.pageTimes || []).map((p) => ({ index: p.index, ms: p.elapsedMs, auto: p.autoAdvanced })),
            curve: allSamples.slice(0, rs.sampleCount)
        },
        quiz: {
            correct: quizCorrect,
            total: (studySession.material?.quiz || []).length,
            focusPct: round1(quizFocusPct),
            answers: quizAnswers,
            curve: allSamples.slice(rs.sampleCount)
        }
    };
}

function resetStudySession() {
    studySession = null;
    const panel = document.getElementById('study-reader');
    if (panel) {
        panel.style.display = 'none';
        panel.classList.remove('is-critical');
    }
}

function initStudySession() {
    const material = getStudyMaterial(CONFIG.studySubject, CONFIG.studyDepth);
    studySession = {
        material,
        pages: material.pages,
        index: 0,
        pageStartPlayMs: 0,
        pageTimes: [],          // { index, elapsedMs, autoAdvanced }
        quizRequested: false,
        phase: 'reading',       // 'reading' | 'quiz'
        readingSnapshot: null,  // analytics counters at the reading→quiz boundary
        quizAnswers: [],        // { index, timeMs, focusAtAnswer, correct }
        currentQStartMs: 0
    };
    const panel = document.getElementById('study-reader');
    if (panel) panel.style.display = 'flex';
    const timerLabel = document.getElementById('study-page-timer-label');
    if (timerLabel) timerLabel.textContent = langText('呢一頁剩低嘅時間', 'Time left on this page');
    const nextBtn = document.getElementById('study-next-btn');
    if (nextBtn && nextBtn.dataset.bound !== '1') {
        nextBtn.dataset.bound = '1';
        nextBtn.addEventListener('click', () => {
            if (!isGameActive || CONFIG.isPaused) return;
            // Enforce the minimum-read gate: the button is disabled before the
            // 1-minute floor, but guard here too against stray clicks.
            const elapsed = Math.max(0, (CONFIG.accumulatedPlayTime || 0) - studySession.pageStartPlayMs);
            if (elapsed < STUDY_PAGE_MIN_MS) return;
            advanceStudyPage(false);
        });
    }
    paintStudyPage();
}

const STUDY_LANG = () => CONFIG.currentLang;

function studyText(node) {
    if (!node) return '';
    return node[STUDY_LANG()] || node.hk || '';
}

// Render one content block into a real DOM node (never innerHTML), so the
// authored notes get clean formatting while staying injection-safe.
function buildStudyBlock(block) {
    const lang = STUDY_LANG();
    if (block.type === 'heading') {
        const el = document.createElement('h4');
        el.className = 'study-block-heading';
        el.textContent = studyText(block.text);
        return el;
    }
    if (block.type === 'lead') {
        const el = document.createElement('p');
        el.className = 'study-block-lead';
        el.textContent = studyText(block.text);
        return el;
    }
    if (block.type === 'note') {
        const el = document.createElement('div');
        el.className = 'study-block-note';
        el.textContent = studyText(block.text);
        return el;
    }
    if (block.type === 'list') {
        const ul = document.createElement('ul');
        ul.className = 'study-block-list';
        (block.items || []).forEach((item) => {
            const li = document.createElement('li');
            li.textContent = studyText(item);
            ul.appendChild(li);
        });
        return ul;
    }
    if (block.type === 'term') {
        const row = document.createElement('div');
        row.className = 'study-block-term';
        const dt = document.createElement('span');
        dt.className = 'study-term-name';
        dt.textContent = studyText(block.term);
        const dd = document.createElement('span');
        dd.className = 'study-term-def';
        dd.textContent = studyText(block.def);
        row.appendChild(dt);
        row.appendChild(dd);
        return row;
    }
    // default: paragraph
    const el = document.createElement('p');
    el.className = 'study-block-para';
    el.textContent = studyText(block.text || block);
    return el;
}

function paintStudyPage() {
    if (!studySession) return;
    const page = studySession.pages[studySession.index];
    if (!page) return;

    const subjectChip = document.getElementById('study-reader-subject');
    if (subjectChip) {
        subjectChip.textContent = `${studyLabel(STUDY_SUBJECT_LABELS, CONFIG.studySubject)} · ${studyLabel(STUDY_DEPTH_LABELS, CONFIG.studyDepth)}`;
    }
    const progress = document.getElementById('study-reader-progress');
    if (progress) {
        progress.textContent = langText(
            `第 ${studySession.index + 1} 頁，共 ${studySession.pages.length} 頁`,
            `Page ${studySession.index + 1} of ${studySession.pages.length}`
        );
    }
    const title = document.getElementById('study-reader-title');
    if (title) title.textContent = studyText(page.title);
    // Topic line under the title (shown on every page so the reader always
    // knows what subject this material is about).
    const topicEl = document.getElementById('study-reader-topic');
    if (topicEl) topicEl.textContent = studyText(studySession.material?.topic);

    // Rebuild the body from structured blocks (notes-style formatting).
    const body = document.getElementById('study-reader-body');
    if (body) {
        body.textContent = '';
        body.scrollTop = 0;
        (page.blocks || []).forEach((block) => body.appendChild(buildStudyBlock(block)));
    }

    const note = document.getElementById('study-quiz-note');
    if (note) note.style.display = 'none';
    const panel = document.getElementById('study-reader');
    if (panel) panel.classList.remove('is-critical');
    renderStudyPageTimer(STUDY_PAGE_LIMIT_MS);
    updateStudyNextButton(0);
}

// The "next / start quiz" button is locked until the reader has spent
// STUDY_PAGE_MIN_MS on this page; before that it shows the remaining lock
// time so the reader knows why it can't advance yet.
function updateStudyNextButton(elapsedMs) {
    const nextBtn = document.getElementById('study-next-btn');
    if (!nextBtn || !studySession) return;
    const isLastPage = studySession.index >= studySession.pages.length - 1;
    const lockRemainingMs = STUDY_PAGE_MIN_MS - elapsedMs;
    let label;
    let disabled;
    if (lockRemainingMs > 0) {
        disabled = true;
        const secs = Math.ceil(lockRemainingMs / 1000);
        label = langText(`請先讀完呢頁（${secs} 秒）`, `Keep reading (${secs} s)`);
    } else {
        disabled = false;
        label = isLastPage ? langText('開始小測', 'Start the quiz') : langText('下一頁', 'Next page');
    }
    // Only touch the DOM when something actually changes (called ~50x/sec).
    if (nextBtn.dataset.k === label) return;
    nextBtn.dataset.k = label;
    nextBtn.classList.toggle('is-quiz', isLastPage);
    nextBtn.disabled = disabled;
    nextBtn.textContent = label;
}

function renderStudyPageTimer(remainingMs) {
    const el = document.getElementById('study-page-timer-value');
    if (!el) return;
    // formatTime treats 0 as "no value" ('—'); an expired page timer must read
    // as a real 00:00 instead.
    const clamped = Math.max(0, remainingMs);
    const text = clamped <= 0 ? '00:00' : GAME_STATS.formatTime(clamped).substring(0, 5);
    // Skip the DOM rebuild when nothing visibly changed — this runs ~50x/sec but
    // the shown value only changes once a second.
    const key = (CONFIG.isPaused ? 'P' : '') + text;
    if (el.dataset.k === key) return;
    el.dataset.k = key;
    if (CONFIG.isPaused) {
        el.innerHTML = `<span class="material-symbols-outlined pause-icon" style="font-size: 1.1em; vertical-align: text-bottom; margin-right: 4px; color: inherit; text-shadow: inherit;">pause_circle</span>${text}`;
    } else {
        updateDigitDisplay(el, text);
    }
}

function advanceStudyPage(auto = false) {
    if (!studySession || studySession.quizRequested) return;
    const elapsed = Math.max(0, (CONFIG.accumulatedPlayTime || 0) - studySession.pageStartPlayMs);
    studySession.pageTimes.push({ index: studySession.index, elapsedMs: Math.round(elapsed), autoAdvanced: auto });

    if (studySession.index >= studySession.pages.length - 1) {
        requestStudyQuiz();
        return;
    }
    studySession.index += 1;
    studySession.pageStartPlayMs = CONFIG.accumulatedPlayTime || 0;
    paintStudyPage();
}

// Map the material's fixed reviewed paper into the runtime question format
// (current language), matching what renderPuzzle / checkAnswer expect.
function buildStudyQuizBank() {
    const quiz = studySession?.material?.quiz || [];
    const lang = CONFIG.currentLang;
    return quiz.map((q) => ({
        question: q.question?.[lang] || q.question?.hk || '',
        options: (q.options?.[lang] || q.options?.hk || []).slice(),
        answer: q.answer,
        explanation: q.explanation?.[lang] || q.explanation?.hk || '',
        skill: langText('溫習小測', 'Study quiz'),
        ageBand: `${studyLabel(STUDY_SUBJECT_LABELS, CONFIG.studySubject)} · ${studyLabel(STUDY_DEPTH_LABELS, CONFIG.studyDepth)}`
    }));
}

// D3-3 + D3-4 boundary: reading phase is complete. Snapshot the analytics so
// reading and quiz can be reported separately, then bring the boat back and run
// the fixed reviewed paper through the normal challenge question flow.
function requestStudyQuiz() {
    if (!studySession || studySession.phase === 'quiz') return;

    // --- D3-3: freeze the reading-phase analytics for the split report ---
    const totalReadMs = studySession.pageTimes.reduce((sum, p) => sum + p.elapsedMs, 0);
    studySession.readingSnapshot = {
        focusedTimeMs: trainingAnalytics.focusedTimeMs,
        playTimeMs: CONFIG.accumulatedPlayTime || 0,
        recoveryCount: trainingAnalytics.recoveryDurationsMs.length,
        recoverySumMs: trainingAnalytics.recoveryDurationsMs.reduce((a, b) => a + b, 0),
        interventionCount: trainingAnalytics.interventionCount,
        sampleCount: trainingAnalytics.focusSamples.length,
        totalReadMs
    };

    // --- D3-4: switch to the quiz phase ---
    studySession.phase = 'quiz';
    studySession.quizRequested = true;

    // Hide the reader; bring the hull + route back into the same scene.
    const panel = document.getElementById('study-reader');
    if (panel) panel.style.display = 'none';
    if (boat) boat.visible = true;
    setVoyageVisible(true);
    // Lay the boat back on the route and settle the chase camera on it.
    if (boat) {
        resetVoyage(boat.position.z);
        boat.position.x = routeXAt(boat.position.z);
        boatYaw = routeYawAt(boat.position.z);
        boat.rotation.y = -boatYaw;
    }

    // Load the fixed reviewed paper and reset the quiz scoreboard.
    questionBank = buildStudyQuizBank();
    currentQuestionIndex = 0;
    CONFIG.score = 0;
    CONFIG.streak = 0;
    CONFIG.wrongAnswers = [];
    studySession.quizAnswers = [];
    studySession.currentQStartMs = performance.now();

    // Flip the HUD from reading (reader, no scoreboard) to quiz (challenge-style
    // score/streak/speed/question panel).
    applyStudyQuizUI();

    // Brief cue, then the first question.
    showTransientCue(langText('📖 讀完喇，開始小測！', '📖 Reading done. Quiz time!'), 4000);
    loadQuestionFromBank();
}

// Quiz-phase HUD: reveal the challenge readouts and the question panel that the
// reading phase kept hidden. The study-session body class stays on so the
// settings panel still drops camera/volume, but the score/speed pieces show.
function applyStudyQuizUI() {
    const show = (id, display = '') => { const el = document.getElementById(id); if (el) el.style.display = display; };
    show('speed-display');
    show('distance-display');
    show('score-display');
    show('streak-display');
    // Borrow the challenge compact-voyage HUD layout for the quiz phase.
    document.body.classList.add('challenge-session');
    const scoreText = document.getElementById('score-text');
    if (scoreText) scoreText.textContent = `0/${TOTAL_QUESTIONS}`;
}

function updateStudyReader() {
    if (!isStudyMode() || !studySession || studySession.quizRequested || !isGameActive) return;
    const elapsed = Math.max(0, (CONFIG.accumulatedPlayTime || 0) - studySession.pageStartPlayMs);
    const remaining = Math.max(0, STUDY_PAGE_LIMIT_MS - elapsed);
    renderStudyPageTimer(remaining);
    updateStudyNextButton(elapsed);
    const panel = document.getElementById('study-reader');
    if (panel) panel.classList.toggle('is-critical', remaining / STUDY_PAGE_LIMIT_MS <= 0.2);
    // 3-minute cap still auto-advances even though the 1-minute floor has
    // long passed by then.
    if (remaining <= 0) {
        advanceStudyPage(true);
    }
}
// --- end Study Mode reading engine -----------------------------------------

function isCompactViewport() {
    return window.innerWidth < 800 || window.innerHeight < 500;
}

function getPerformanceProfile() {
    const ua = navigator.userAgent;
    const dpr = window.devicePixelRatio || 1;
    const isMobile = /iPhone|iPad|iPod|Android/i.test(ua);
    const isWindows = /Windows/i.test(ua);
    const memoryGb = navigator.deviceMemory || 8;
    const cores = navigator.hardwareConcurrency || 8;
    const compactViewport = isCompactViewport();
    const lowPowerDevice = isMobile || isWindows || memoryGb <= 8 || cores <= 8 || compactViewport;
    const ultraLowProfile = isMobile || (isWindows && (memoryGb <= 8 || compactViewport));

    return {
        isMobile,
        isWindows,
        memoryGb,
        cores,
        compactViewport,
        lowPowerDevice,
        ultraLowProfile,
        pixelRatioCap: ultraLowProfile ? 1.0 : isWindows ? 1.1 : compactViewport ? 1.25 : Math.min(dpr, 1.5),
        // Hardware MSAA everywhere: navigator.deviceMemory caps at 8, so the
        // old `memoryGb <= 8` gate classified virtually every device as low
        // power and silently disabled AA on all of them (hence the jagged
        // hull). MSAA is resolved in fixed-function hardware and is cheap on
        // modern GPUs incl. mobile tilers; heavier knobs below pay for it.
        antialias: true,
        msaaSamples: ultraLowProfile ? 2 : 4,
        usePostProcessing: !(isWindows || lowPowerDevice),
        enableShadows: !lowPowerDevice,
        shadowMapSize: ultraLowProfile ? 512 : compactViewport ? 768 : 1024,
        // One notch lower than before to offset the MSAA cost on weak GPUs.
        waterResolution: ultraLowProfile ? 160 : lowPowerDevice ? 224 : 320,
        textureAnisotropy: ultraLowProfile ? 2 : lowPowerDevice ? 4 : 8,
        particleMultiplier: ultraLowProfile ? 0.45 : lowPowerDevice ? 0.65 : 1.0
    };
}

const PERFORMANCE_PROFILE = getPerformanceProfile();

function getAdaptiveRenderScale() {
    const dpr = window.devicePixelRatio || 1;
    return Math.min(dpr, PERFORMANCE_PROFILE.pixelRatioCap);
}

const DIFFICULTY_PROFILES = {
    easy: {
        ageBand: { hk: '7-10 歲', en: 'Ages 7-10' },
        promptAge: 'primary students aged 7-10',
        skillPool: ['pattern', 'classification', 'everyday math']
    },
    medium: {
        ageBand: { hk: '11-13 歲', en: 'Ages 11-13' },
        promptAge: 'middle school students aged 11-13',
        skillPool: ['sequence', 'logic deduction', 'multi-step math']
    },
    hard: {
        ageBand: { hk: '14-16 歲', en: 'Ages 14-16' },
        promptAge: 'secondary students aged 14-16',
        skillPool: ['stroop conflict', 'reverse instruction', 'hidden rule detection']
    }
};

const ASSET_URLS = {
    boat: new URL('../../assets/EGGShip2.glb', import.meta.url).href,
    waterNormal: new URL('../../assets/water_normal.jpg', import.meta.url).href,
    splash: new URL('../../assets/splash.png', import.meta.url).href,
    hdrDay: new URL('../../assets/sky_day_2.hdr', import.meta.url).href,
    hdrNight: new URL('../../assets/sky_moon.hdr', import.meta.url).href,
    bgmNature: new URL('../../bgm/nature.mp3', import.meta.url).href,
    bgmRight: new URL('../../bgm/rightanswer.mp3', import.meta.url).href,
    bgmWrong: new URL('../../bgm/error.mp3', import.meta.url).href,
    bgmAlert: new URL('../../bgm/focusalert.mp3', import.meta.url).href
};

const HUD_GRADIENTS = {
    focus: [
        { max: 19, gradient: 'linear-gradient(90deg, #04070d 0%, #0b1220 100%)', glow: 'none', tone: '#7b8ba5' },
        { max: 44, gradient: 'linear-gradient(90deg, #04070d 0%, #112743 52%, #1c4f88 100%)', glow: '0 0 14px rgba(61, 122, 201, 0.2)', tone: '#7dd3fc' },
        { max: 74, gradient: 'linear-gradient(90deg, #04070d 0%, #0d3a48 50%, #18b8c9 100%)', glow: '0 0 16px rgba(24, 184, 201, 0.24)', tone: '#67e8f9' },
        { max: 100, gradient: 'linear-gradient(90deg, #04070d 0%, #0f4f59 40%, #35f0df 100%)', glow: '0 0 18px rgba(53, 240, 223, 0.32)', tone: '#99f6e4' }
    ],
    speed: [
        { max: 19, gradient: 'linear-gradient(90deg, #050608 0%, #12070a 100%)', glow: 'none', tone: '#94a3b8' },
        { max: 44, gradient: 'linear-gradient(90deg, #050608 0%, #261014 52%, #6a171f 100%)', glow: '0 0 14px rgba(190, 24, 45, 0.18)', tone: '#fda4af' },
        { max: 74, gradient: 'linear-gradient(90deg, #050608 0%, #321114 42%, #bc2d24 100%)', glow: '0 0 16px rgba(220, 38, 38, 0.24)', tone: '#fca5a5' },
        { max: 100, gradient: 'linear-gradient(90deg, #050608 0%, #3c1114 36%, #ff5a36 100%)', glow: '0 0 18px rgba(255, 90, 54, 0.32)', tone: '#fdba74' }
    ]
};

// --- Stroop stimulus (hard difficulty only) ---
// A real color/word-conflict task: the WORD names one color, the FONT shows
// another; the player must answer the font color under time pressure.
const STROOP_COLORS = [
    { hk: '紅色', en: 'RED', hex: '#ef4444' },
    { hk: '藍色', en: 'BLUE', hex: '#3b82f6' },
    { hk: '綠色', en: 'GREEN', hex: '#22c55e' },
    { hk: '黃色', en: 'YELLOW', hex: '#eab308' },
    { hk: '紫色', en: 'PURPLE', hex: '#a855f7' },
    { hk: '橙色', en: 'ORANGE', hex: '#f97316' }
];

const STROOP_TIME_LIMIT_MS = 9000;
let stroopTimerId = null;

function clearStroopTimer() {
    if (stroopTimerId) {
        clearInterval(stroopTimerId);
        stroopTimerId = null;
    }
    const timerEl = document.getElementById('question-timer');
    if (timerEl) {
        timerEl.textContent = '';
        timerEl.classList.remove('stroop-active', 'is-urgent');
    }
}

function generateStroopPuzzle(index = 0) {
    const isHk = CONFIG.currentLang === 'hk';
    const n = STROOP_COLORS.length;
    const wordIdx = index % n;
    const displayIdx = (wordIdx + 1 + (index % (n - 1))) % n; // guaranteed !== wordIdx
    const word = STROOP_COLORS[wordIdx];
    const display = STROOP_COLORS[displayIdx];

    // Options always include the correct font color AND the trap word meaning.
    const others = STROOP_COLORS.filter((c) => c !== word && c !== display);
    const extra1 = others[index % others.length];
    const extra2 = others[(index + 1) % others.length];
    const pool = [display, word, extra1, extra2];
    const rot = index % 4;
    const rotated = pool.slice(rot).concat(pool.slice(0, rot));
    const label = (c) => (isHk ? c.hk : c.en);

    return normalizeQuestionItem({
        type: 'stroop',
        word: label(word),
        displayColor: display.hex,
        question: isHk ? '呢個字係用咩顏色顯示？' : 'What COLOR is this word displayed in?',
        options: rotated.map(label),
        answer: rotated.indexOf(display),
        explanation: isHk ? '要答字體顯示嘅顏色，唔好被字嘅意思誤導。' : 'Answer the display color, not what the word says.',
        skill: isHk ? '顏色文字題' : 'Color-word test',
        ageBand: getAgeBandLabel(),
        validation: isHk ? '字體顏色先係答案' : 'The font color is the answer',
        source: 'fallback',
        isMock: true
    });
}

function getFallbackQuestions(count = 10) {
    const fallback = [];
    const seen = new Set(questionBank.map(questionSignature));
    let attempts = 0;

    while (fallback.length < count && attempts < 120) {
        const candidate = generateMockPuzzle(fallbackQuestionCursor + attempts);
        const signature = questionSignature(candidate);
        if (signature && !seen.has(signature)) {
            seen.add(signature);
            fallback.push(candidate);
        }
        attempts += 1;
    }

    fallbackQuestionCursor += attempts;
    persistFallbackQuestionCursor(fallbackQuestionCursor);
    return fallback;
}

const FALLBACK_CURSOR_STORAGE_KEY = 'fallback_question_cursor_v1';

function loadFallbackQuestionCursor() {
    try {
        const rawValue = Number(localStorage.getItem(FALLBACK_CURSOR_STORAGE_KEY));
        if (Number.isFinite(rawValue) && rawValue >= 0) {
            return Math.floor(rawValue);
        }
    } catch (error) {
        console.warn('[Fallback] Failed to read fallback cursor from localStorage.', error);
    }

    return Math.floor(Math.random() * TOTAL_QUESTIONS);
}

function persistFallbackQuestionCursor(value = 0) {
    try {
        localStorage.setItem(FALLBACK_CURSOR_STORAGE_KEY, String(Math.max(0, Math.floor(value))));
    } catch (error) {
        console.warn('[Fallback] Failed to persist fallback cursor.', error);
    }
}

// --- Router System ---
const ROUTER = {
    routes: {
        '': 'home',
        '#': 'home',
        '#home': 'home',
        '#login': 'login',
        '#game': 'game',
        '#results': 'results'
    },
    
    init() {
        window.addEventListener('hashchange', () => this.handleRoute());
        this.handleRoute(); // Handle initial load
    },

    navigate(path) {
        window.location.hash = path;
    },

    handleRoute() {
        const hash = window.location.hash || '#home';
        const route = this.routes[hash] || 'home'; // Fallback to home (404 handling)
        
        console.log(`Navigating to: ${route} (${hash})`);
        
        // Hide all screens first
        document.getElementById('landing-page').style.display = 'none';
        document.getElementById('start-screen').style.display = 'none';
        document.getElementById('ui-container').style.display = 'none';
        document.getElementById('results-screen').style.display = 'none';
        document.getElementById('canvas-container').style.display = 'none';
        document.getElementById('difficulty-screen').style.display = 'none';
        const modeScreen = document.getElementById('mode-selection-screen');
        if (modeScreen) modeScreen.style.display = 'none';
        
        // Stop Game Loop if leaving game
        if (route !== 'game') {
            isGameActive = false;
            stopBGM();
        }

        switch(route) {
            case 'home':
                leaveEEGMode();
                document.getElementById('landing-page').style.display = 'block';
                break;
            case 'login':
                document.getElementById('start-screen').style.display = 'flex';
                // Check if user is logged in, if so show mode selection
                if (CONFIG.currentUser) {
                    document.getElementById('login-form').style.display = 'none';
                    document.getElementById('mode-selection-screen').style.display = 'flex';
                } else {
                    document.getElementById('login-form').style.display = 'block';
                    if (document.getElementById('mode-selection-screen')) document.getElementById('mode-selection-screen').style.display = 'none';
                    document.getElementById('difficulty-screen').style.display = 'none';
                }
                break;
            case 'game':
                // Check if we have valid game state, if not redirect to login
                if (!CONFIG.currentUser) {
                    this.navigate('#login');
                    return;
                }
                
                document.getElementById('ui-container').style.display = 'flex';
                document.getElementById('canvas-container').style.display = 'block';
                updateModeStatusUI();
                
                // If game not active (e.g. refresh), restart or resume?
                // For simplicity, we restart if state is lost, but try to persist via sessionStorage if needed.
                // Current requirement: "Ensure user stays on current page".
                // If we are here and game is not running, we should start it.
                if (!isGameActive) {
                    // Restore state or start new? 
                    // Let's start new for now as 3D state restoration is complex without serialization.
                    // But we set isGameActive = true to allow animate loop.
                    initGameSession();
                }
                break;
            case 'results':
                document.getElementById('results-screen').style.display = 'flex';
                // Render results if data exists
                renderResults();
                break;
        }
    }
};

// --- Game Stats & Persistence ---
const GAME_STATS = {
    saveBest(distance, accuracy, timeMs) {
        try {
            const bestDist = parseFloat(localStorage.getItem('best_distance') || '0');
            const bestAcc = parseFloat(localStorage.getItem('best_accuracy') || '0');
            const bestTime = parseFloat(localStorage.getItem('best_time') || '999999999'); 
            
            const isNewDist = distance > bestDist;
            const isNewAcc = accuracy > bestAcc;
            const isNewTime = timeMs < bestTime && accuracy === 100;
            
            if (distance > bestDist) localStorage.setItem('best_distance', distance.toFixed(1));
            if (accuracy > bestAcc) localStorage.setItem('best_accuracy', accuracy.toFixed(1));
            if (timeMs < bestTime) localStorage.setItem('best_time', timeMs.toString());
            
            return { isNewDist, isNewAcc, isNewTime };
        } catch (e) {
            console.warn('localStorage error:', e);
            return { isNewDist: false, isNewAcc: false, isNewTime: false };
        }
    },
    
    getBest() {
        try {
            return {
                distance: localStorage.getItem('best_distance') || '—',
                accuracy: localStorage.getItem('best_accuracy') || '—',
                time: localStorage.getItem('best_time') || '—'
            };
        } catch (e) {
            return { distance: '—', accuracy: '—', time: '—' };
        }
    },
    
    formatTime(ms) {
        if (ms === '—' || !ms) return '—';
        const totalSeconds = Math.floor(ms / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        const millis = Math.floor((ms % 1000) / 10); // 2 digits
        return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(2, '0')}`;
    }
};

// --- Audio Context ---
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
const SOUNDS = {
    // `oceanwavesmp3.mp3` is an invalid placeholder on this machine.
    // Leave it disabled so page startup and game flow do not get blocked by media load errors.
    bgmOcean: null,
    bgmNature: new Audio(ASSET_URLS.bgmNature),
    correct: new Audio(ASSET_URLS.bgmRight),
    wrong: new Audio(ASSET_URLS.bgmWrong),
    alert: new Audio(ASSET_URLS.bgmAlert)
};

Object.values(SOUNDS).forEach((sound) => {
    if (sound) sound.preload = 'none';
});

// Configure Audio
if (SOUNDS.bgmOcean) SOUNDS.bgmOcean.loop = true;
SOUNDS.bgmNature.loop = true;
if (SOUNDS.bgmOcean) SOUNDS.bgmOcean.volume = 0.5;
SOUNDS.bgmNature.volume = 0.3;
SOUNDS.correct.volume = 0.8;
SOUNDS.wrong.volume = 0.8;
SOUNDS.alert.volume = 0.8;
// Re-apply the user's stored volume settings on top of the base mix.
applyAudioVolumes();

const TOTAL_QUESTIONS = 10;
const INITIAL_AI_TIMEOUT_MS = 8000;
const BACKGROUND_AI_TIMEOUT_MS = 15000;
const INITIAL_PLAYABLE_QUESTIONS = 4;
const SIMULATION_STABLE_SEGMENT_PROBABILITY = 0.8;
const DEFAULT_FOCUS_TRAINING = {
    stableThreshold: 50,
    lowThreshold: 45,
    recoveryThreshold: 55,
    promptDelayMs: 400,
    triggerDurationMs: 5000,
    interventionDurationMs: 12000,
    interventionCooldownMs: 10000,
    boostDurationMs: 5000
};

// Real-EEG thresholds. The defaults above are tuned to the simulation/camera
// focus curve, which sits much higher than a headset's eSense attention:
// NeuroSky documents 40-60 as NEUTRAL, 20-40 as reduced and 60+ as elevated.
// Judging a real wearer against a 50 "stable" bar therefore marked ordinary
// neutral attention as drifting and fired the breathing cue almost constantly.
// These bands follow NeuroSky's own scale instead.
const EEG_FOCUS_TRAINING = {
    stableThreshold: 40,    // holding neutral attention or better = on task
    lowThreshold: 30,       // into the "reduced attention" band = really drifting
    recoveryThreshold: 45
};

// Per-session copy: adaptive personalization reassigns this at session start;
// the shared defaults above are never mutated.
let FOCUS_TRAINING = { ...DEFAULT_FOCUS_TRAINING };

// Base profile for this session's input source (EEG reads on a different scale).
function baseFocusTraining() {
    return selectedInputMode === 'eeg'
        ? { ...DEFAULT_FOCUS_TRAINING, ...EEG_FOCUS_TRAINING }
        : { ...DEFAULT_FOCUS_TRAINING };
}

// --- Flow charge (training mode's countable win) ---
// Hold focus at/above the personal stable threshold and the ring charges; a
// full ring mints one flow star. Distraction only pauses the charge — it
// never drains (gentle by design: the win structure rewards sustained focus,
// losing it must not punish).
const FLOW_CHARGE_MS = 25000;
const RESCUE_CHARGE_MULTIPLIER = 1.5; // faster refill right after a breathing rescue
const FLOW_RING_CIRCUMFERENCE = 2 * Math.PI * 26; // matches SVG r=26

// --- Weather empathy (the sea mirrors the mind) ---
// gloom 0 = the environment's normal look, 1 = full mist. Sustained
// distraction rolls the mist in; recovery clears it. The breathing scene can
// pin the value (weatherGloomHold) for its "mist parts as you exhale" beat.
// Bystanders read the player's state from the weather alone — no HUD needed.
let weatherGloom = 0;
let weatherGloomTarget = 0;
let weatherGloomHold = null;
let weatherWasActive = false;
const WEATHER_MIST_FOG_COLOR = new THREE.Color(0x93a4b5);
const WEATHER_MIST_WATER_COLOR = new THREE.Color(0x33474a);
const WEATHER_MIST_FOG_DENSITY = 0.0155;

// --- Golden moment (Real EEG exclusive) ---
// When attention AND meditation are both high for a few seconds, the scene
// shifts into a warm golden hour: the dual-axis payoff only a real headset
// can unlock. Simulation/camera sessions never see it (no meditation signal).
let goldenLevel = 0;
let goldenTarget = 0;
let goldenHoldMs = 0;
let goldenHold = null; // debug/booth override
let goldenAnnouncedSessionId = -1;
const GOLDEN_ATTENTION_MIN = 70;
const GOLDEN_SUSTAIN_MS = 4000;
const GOLDEN_SUN_COLOR = new THREE.Color(0xffc981);
const GOLDEN_FOG_COLOR = new THREE.Color(0xffe2bd);
const GOLDEN_WATER_COLOR = new THREE.Color(0x0e5f6b);

function updateWeatherTarget(effectiveFocus) {
    if (weatherGloomHold !== null) {
        weatherGloomTarget = weatherGloomHold;
        return;
    }
    if (!isGameActive) {
        weatherGloomTarget = 0;
        return;
    }
    // Hysteresis: mist rolls in below the low threshold, clears once the
    // player is back above their stable line, and holds in between.
    if (effectiveFocus < FOCUS_TRAINING.lowThreshold) {
        weatherGloomTarget = 1;
    } else if (effectiveFocus >= FOCUS_TRAINING.stableThreshold) {
        weatherGloomTarget = 0;
    }
}

// Called once per frame, after the environment transition lerp, so the mood
// grading (mist + golden hour) always has the final word on fog/light/water.
function applyWeatherMood(deltaSec) {
    if (!scene || !scene.fog) return;

    // Mist rolls in slowly (~7s feel) and clears a little faster (~5s).
    const lambda = weatherGloomTarget > weatherGloom ? 0.33 : 0.5;
    weatherGloom = THREE.MathUtils.damp(weatherGloom, weatherGloomTarget, lambda, deltaSec);
    // Golden hour fades in/out over a similar timescale.
    goldenLevel = THREE.MathUtils.damp(goldenLevel, goldenTarget, 0.45, deltaSec);

    const g = weatherGloom;
    const k = goldenLevel;
    if (g < 0.004 && k < 0.004) {
        if (!weatherWasActive) return;
        weatherWasActive = false; // settle exactly on the canonical look once
    } else {
        weatherWasActive = true;
    }

    // Ease actual values toward the mood-mixed goal (also keeps day/night
    // theme switches smooth while a mood is active).
    const ease = Math.min(1, deltaSec * 2.5);
    scene.fog.color.lerp(
        _weatherFogColor.copy(envState.targetFogColor)
            .lerp(WEATHER_MIST_FOG_COLOR, g)
            .lerp(GOLDEN_FOG_COLOR, k * 0.6),
        ease
    );
    scene.fog.density = THREE.MathUtils.lerp(
        scene.fog.density,
        THREE.MathUtils.lerp(envState.targetFogDensity, WEATHER_MIST_FOG_DENSITY, g),
        ease
    );
    if (directionalLight) {
        directionalLight.intensity = THREE.MathUtils.lerp(
            directionalLight.intensity,
            envState.targetSunIntensity * (1 - 0.45 * g) * (1 + 0.18 * k),
            ease
        );
        directionalLight.color.lerp(
            _weatherSunColor.copy(envState.targetSunColor).lerp(GOLDEN_SUN_COLOR, k),
            ease
        );
    }
    if (ambientLight) {
        ambientLight.intensity = THREE.MathUtils.lerp(
            ambientLight.intensity,
            envState.targetAmbientIntensity * (1 - 0.22 * g) * (1 + 0.08 * k),
            ease
        );
    }
    if (renderer) {
        renderer.toneMappingExposure = THREE.MathUtils.lerp(
            renderer.toneMappingExposure,
            envState.targetExposure * (1 - 0.12 * g) * (1 + 0.08 * k),
            ease
        );
    }
    if (water?.material?.uniforms?.waterColor) {
        water.material.uniforms.waterColor.value.lerp(
            _weatherWaterColor.copy(envState.targetWaterColor)
                .lerp(WEATHER_MIST_WATER_COLOR, g)
                .lerp(GOLDEN_WATER_COLOR, k * 0.7),
            ease
        );
    }
    if (water?.material?.uniforms?.sunColor) {
        water.material.uniforms.sunColor.value.lerp(
            _weatherWaterSun.copy(envState.targetSunColor).lerp(GOLDEN_SUN_COLOR, k),
            ease
        );
    }
    // Dim + blur the HDR sky with the mist; warm it slightly in golden hour.
    scene.backgroundIntensity = THREE.MathUtils.lerp(
        scene.backgroundIntensity ?? 1, (1 - 0.5 * g) * (1 + 0.1 * k), ease
    );
    scene.backgroundBlurriness = THREE.MathUtils.lerp(scene.backgroundBlurriness ?? 0, 0.3 * g, ease);
}
const _weatherFogColor = new THREE.Color();
const _weatherWaterColor = new THREE.Color();
const _weatherSunColor = new THREE.Color();
const _weatherWaterSun = new THREE.Color();

// Golden-moment state machine, ticked from the game loop. Real EEG only.
function updateGoldenMoment(deltaMs) {
    if (goldenHold !== null) {
        goldenTarget = goldenHold ? 1 : 0;
    } else {
        const dualAxisLive = selectedInputMode === 'eeg' && latestEEG.meditation !== null;
        const qualifies = dualAxisLive && isGameActive && !CONFIG.isPaused
            && focusLevel >= GOLDEN_ATTENTION_MIN
            && latestEEG.meditation >= MEDITATION_FLOW_THRESHOLD;
        if (qualifies) {
            goldenHoldMs += deltaMs;
            if (goldenHoldMs >= GOLDEN_SUSTAIN_MS) goldenTarget = 1;
        } else {
            goldenHoldMs = 0;
            goldenTarget = 0;
        }
    }

    // Track time spent in the golden state for the results dashboard, and
    // announce the first entry of the session (gentle, once only).
    if (goldenLevel > 0.6 && isGameActive && !CONFIG.isPaused) {
        trainingAnalytics.goldenTimeMs += deltaMs;
        if (goldenAnnouncedSessionId !== activeGameSessionId) {
            goldenAnnouncedSessionId = activeGameSessionId;
            const banner = document.getElementById('star-banner');
            const bannerText = document.getElementById('star-banner-text');
            if (banner && bannerText) {
                bannerText.textContent = langText(
                    '🌅 黃金時刻：你而家又專注又放鬆',
                    '🌅 Golden moment: you are focused and calm at the same time'
                );
                banner.style.display = '';
                banner.classList.remove('is-in');
                void banner.offsetWidth;
                banner.classList.add('is-in');
                setTimeout(() => {
                    banner.classList.remove('is-in');
                    setTimeout(() => { banner.style.display = 'none'; }, 500);
                }, 2600);
            }
        }
    }
}

// Adapt the recovery bar to the player's own recent history (simple clamped
// rules, deliberately not ML — easy to explain to judges):
// - recoveryThreshold rises from 55 toward 65 as average focus stability
//   across the last sessions improves.
// - triggerDurationMs tightens from 5000ms toward a 3500ms floor as the
//   player's average recovery gets faster.
// Fewer than 3 past sessions -> pure defaults (first-timers never face a
// harder bar).
async function resolveAdaptiveFocusTraining() {
    const base = baseFocusTraining();
    FOCUS_TRAINING = { ...base };
    try {
        const history = await getSessionHistory(5);
        if (!Array.isArray(history) || history.length < 3) {
            console.info('[Adaptive] Using default thresholds (history:', history?.length || 0, 'sessions)');
            return FOCUS_TRAINING;
        }
        const avg = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
        const avgFocusedRatio = avg(history.map((s) => Math.max(0, Math.min(100, s.focusedRatio || 0))));
        const avgRecoveryMs = avg(history.map((s) => Math.max(0, s.avgRecoveryMs || 0)));

        // Personalisation nudges the session's own base upward; it must not drag
        // an EEG session back onto the simulation scale.
        const recoveryThreshold = Math.round(
            Math.min(base.recoveryThreshold + 10, Math.max(base.recoveryThreshold, base.recoveryThreshold + (avgFocusedRatio - 50) * 0.2))
        );
        const triggerDurationMs = Math.round(
            Math.min(5000, Math.max(3500, 3500 + avgRecoveryMs * 0.15))
        );

        FOCUS_TRAINING = { ...base, recoveryThreshold, triggerDurationMs };
        console.info('[Adaptive] Personalized thresholds for this session:', {
            sessions: history.length,
            avgFocusedRatio: Math.round(avgFocusedRatio * 10) / 10,
            avgRecoverySec: Math.round(avgRecoveryMs / 100) / 10,
            recoveryThreshold,
            triggerDurationMs
        });
    } catch (e) {
        console.warn('[Adaptive] Falling back to default thresholds.', e);
    }
    return FOCUS_TRAINING;
}
let isWaitingForQuestions = false;

const FOCUS_SAMPLE_INTERVAL_MS = 2000;
const FOCUS_SAMPLE_CAP = 1800; // 1 hour at 2s per sample

function createTrainingAnalytics() {
    return {
        focusedTimeMs: 0,
        recoveryDurationsMs: [],
        recoveryPending: false,
        currentRecoveryMs: 0,
        lowFocusStreakMs: 0,
        interventionCount: 0,
        promptActive: false,
        interventionActive: false,
        interventionStartMs: 0,
        interventionEndsAt: 0,
        interventionCooldownUntil: 0,
        boostActive: false,
        boostEndsAt: 0,
        // Flow charge: fills while focus is held, one star per full ring.
        flowCharge: 0,
        flowStars: 0,
        chargeBoostUntil: 0,
        starGlideUntil: 0,
        // Time spent in the dual-axis golden state (Real EEG only).
        goldenTimeMs: 0,
        // Lighthouses passed this session.
        checkpointCount: 0,
        // Silent focus timeline for the results dashboard (one value per ~2s).
        focusSamples: [],
        sampleAccumulatorMs: 0
    };
}

const I18N = {
    // HUD and loading text owned by the runtime. Same writing rules as
    // app/i18n.js: plain words, and no mixing of the two languages in one line.
    hk: {
        logout: "登出",
        back_home: "返回首頁",
        focus_level: "專注分數",
        stability: "穩定程度",
        speed: "船速",
        distance: "距離",
        voyage_title: "航線圖",
        puzzle_title: "題目",
        game_question_title: "題目",
        correct: "答啱！",
        incorrect: "答錯",
        explanation: "解釋",
        preparing_game: "準備緊場景…",
        loading_boat: "載入緊隻船…",
        loading_water: "載入緊海面…",
        loading_sky: "載入緊天空…",
        loading_ai_connect: "連接緊人工智能題庫…",
        loading_ai_parse: "整理緊題目…",
        loading_ai_ready: "人工智能題目準備好",
        loading_failed: "載入唔到",
        retry: "再試一次",
        mode_idle: "待命",
        device_waiting: "等待中",
        choose_mode: "請先揀模式",
        mode_real_or_sim: "揀腦電波頭帶或者相機模式",
        mode_simulation: "相機模式",
        device_virtual: "相機鏡頭",
        mode_simulation_title: "用緊相機",
        mode_simulation_detail: "用呢部機嘅鏡頭",
        mode_demo: "示範模式",
        device_demo: "內置曲線",
        mode_demo_title: "用緊示範模式",
        mode_real: "腦電波頭帶",
        state_ready: "準備好",
        state_searching: "搵緊",
        state_connected: "已連接",
        state_streaming: "收緊數據",
        state_warning: "未有訊號",
        state_blocked: "被阻擋",
        state_virtual: "相機",
        mode_real_standby: "頭帶待命中",
        mode_searching_device: "搵緊頭帶",
        mode_bridge_connected: "連接程式已接通",
        mode_live_active: "頭帶運作中",
        mode_signal_pending: "訊號未穩定",
        mode_blocked: "頭帶用唔到",
        waiting_live_data: "等緊頭帶嘅數據",
        signal_flowing: "訊號正常",
        adjust_sensor: "請調整頭帶嘅位置",
        permissions_check: "請檢查電腦嘅權限設定"
    },
    en: {
        logout: "Log out",
        back_home: "Back to home",
        focus_level: "Focus score",
        stability: "Steadiness",
        speed: "Boat speed",
        distance: "Distance",
        voyage_title: "Route map",
        puzzle_title: "Question",
        game_question_title: "Question",
        correct: "Right!",
        incorrect: "Wrong",
        explanation: "Explanation",
        preparing_game: "Getting the scene ready…",
        loading_boat: "Loading the boat…",
        loading_water: "Loading the sea…",
        loading_sky: "Loading the sky…",
        loading_ai_connect: "Connecting to the AI question bank…",
        loading_ai_parse: "Sorting the questions…",
        loading_ai_ready: "AI questions ready",
        loading_failed: "Loading failed",
        retry: "Try again",
        mode_idle: "Idle",
        device_waiting: "Waiting",
        choose_mode: "Choose a mode first",
        mode_real_or_sim: "Pick the headband or camera mode",
        mode_simulation: "Camera mode",
        device_virtual: "Webcam",
        mode_simulation_title: "Using the camera",
        mode_simulation_detail: "This device's camera",
        mode_demo: "Demo mode",
        device_demo: "Built-in curve",
        mode_demo_title: "Using demo mode",
        mode_real: "Brainwave headband",
        state_ready: "Ready",
        state_searching: "Searching",
        state_connected: "Connected",
        state_streaming: "Receiving data",
        state_warning: "No signal",
        state_blocked: "Blocked",
        state_virtual: "Camera",
        mode_real_standby: "Headband on standby",
        mode_searching_device: "Looking for the headband",
        mode_bridge_connected: "Link program connected",
        mode_live_active: "Headband is working",
        mode_signal_pending: "Signal not steady yet",
        mode_blocked: "Headband unavailable",
        waiting_live_data: "Waiting for headband data",
        signal_flowing: "Signal is fine",
        adjust_sensor: "Adjust the headband",
        permissions_check: "Check this computer's permission settings"
    }
};


function langText(hk, en) {
    return CONFIG.currentLang === 'hk' ? hk : en;
}

function formatAverageRecovery(ms) {
    if (!Number.isFinite(ms) || ms <= 0) {
        return '—';
    }

    const seconds = ms / 1000;
    return `${seconds.toFixed(seconds >= 10 ? 1 : 2)}s`;
}

function showBreathingPrompt(message = langText('留意自己嘅呼吸，慢慢將注意力帶返嚟畫面。', 'Notice your breathing. Gently bring your attention back to the screen.')) {
    const promptEl = document.getElementById('breathing-prompt');
    const textEl = document.getElementById('breathing-prompt-text');
    if (!promptEl) return;

    // Don't let a flavour cue sit under the breathing prompt (they share the
    // bottom stack); hide the onboarding/voyage cue while the prompt is up.
    const cue = document.getElementById('onboarding-cue');
    if (cue && cue.classList.contains('is-in')) {
        cue.classList.remove('is-in');
        setTimeout(() => { if (!cue.classList.contains('is-in')) cue.style.display = 'none'; }, 600);
    }

    if (textEl) textEl.textContent = message;
    // The game loop calls this every frame while focus stays low — only chime
    // on the frame the prompt actually appears.
    if (!promptEl.classList.contains('active')) playAlertSound();
    promptEl.style.display = 'flex';
    promptEl.classList.add('active');
}

function hideBreathingPrompt() {
    const promptEl = document.getElementById('breathing-prompt');
    if (!promptEl) return;
    promptEl.classList.remove('active');
    promptEl.style.display = 'none';
}

function isFocusBoostActive(now = performance.now()) {
    return trainingAnalytics.boostActive && now < trainingAnalytics.boostEndsAt;
}

function getEffectiveFocusLevel(now = performance.now()) {
    if (isFocusBoostActive(now)) {
        return 100;
    }

    return focusLevel;
}

function hideBreathingIntervention() {
    weatherGloomHold = null; // hand the mist back to the live focus signal
    const overlay = document.getElementById('breathing-intervention');
    if (!overlay) return;
    overlay.classList.remove('active', 'phase-inhale', 'phase-hold', 'phase-exhale');
    overlay.style.display = 'none';
}

function renderBreathingIntervention(now = performance.now()) {
    const overlay = document.getElementById('breathing-intervention');
    if (!overlay || !trainingAnalytics.interventionActive) return;

    const titleEl = document.getElementById('breathing-title');
    const phaseEl = document.getElementById('breathing-phase');
    const helperEl = document.getElementById('breathing-helper');
    const elapsed = Math.max(0, now - trainingAnalytics.interventionStartMs);
    const cycleElapsed = elapsed % 12000;

    let phaseClass = 'phase-inhale';
    let phaseTitle = langText('慢慢吸氣', 'Breathe in slowly');
    let phaseText = langText('吸氣', 'Breathe in');
    let helperText = langText('跟住個圈由細變大，用 4 秒吸氣。', 'Follow the ring as it grows. Breathe in for 4 seconds.');

    if (cycleElapsed >= 4000 && cycleElapsed < 8000) {
        phaseClass = 'phase-hold';
        phaseTitle = langText('停一停，忍住', 'Hold it there');
        phaseText = langText('忍住', 'Hold');
        helperText = langText('個圈停喺最大，忍住 4 秒。', 'The ring stays at its largest. Hold for 4 seconds.');
    } else if (cycleElapsed >= 8000) {
        phaseClass = 'phase-exhale';
        phaseTitle = langText('慢慢呼氣，睇住啲霧散開', 'Breathe out slowly and watch the mist clear');
        phaseText = langText('呼氣', 'Breathe out');
        helperText = langText('跟住個圈由大變細，用 4 秒呼氣。', 'Follow the ring as it shrinks. Breathe out for 4 seconds.');
    }

    // The mist parts as you exhale: each cycle's exhale phase visibly clears
    // a slice of the gloom, so the world itself rewards the breathing.
    const totalCycles = Math.max(1, Math.round(FOCUS_TRAINING.interventionDurationMs / 12000));
    const cycleIndex = Math.min(totalCycles - 1, Math.floor(elapsed / 12000));
    const clearedPerCycle = 0.65 / totalCycles;
    const gloomAtCycleStart = 1 - cycleIndex * clearedPerCycle;
    if (phaseClass === 'phase-exhale') {
        const exhaleProgress = THREE.MathUtils.clamp((cycleElapsed - 8000) / 4000, 0, 1);
        weatherGloomHold = gloomAtCycleStart - clearedPerCycle * exhaleProgress;
    } else {
        weatherGloomHold = gloomAtCycleStart;
    }

    overlay.style.display = 'flex';
    overlay.classList.add('active');
    overlay.classList.remove('phase-inhale', 'phase-hold', 'phase-exhale');
    overlay.classList.add(phaseClass);

    if (titleEl) titleEl.textContent = phaseTitle;
    if (phaseEl) phaseEl.textContent = phaseText;
    if (helperEl) helperEl.textContent = helperText;

    renderBreathingEegFeedback();
}

function startBreathingIntervention(now = performance.now()) {
    hideBreathingPrompt();
    weatherGloomHold = 1; // the mist locks in as the breathing scene opens
    trainingAnalytics.interventionActive = true;
    trainingAnalytics.interventionCount += 1;
    trainingAnalytics.interventionStartMs = now;
    trainingAnalytics.interventionEndsAt = now + FOCUS_TRAINING.interventionDurationMs;
    trainingAnalytics.interventionCooldownUntil = trainingAnalytics.interventionEndsAt + FOCUS_TRAINING.interventionCooldownMs;
    trainingAnalytics.lowFocusStreakMs = 0;
    const overlay = document.getElementById('breathing-intervention');
    if (overlay) {
        overlay.style.display = 'flex';
        overlay.classList.add('active');
        overlay.classList.remove('phase-inhale', 'phase-hold', 'phase-exhale');
        void overlay.offsetWidth;
        requestAnimationFrame(() => renderBreathingIntervention(performance.now()));
        return;
    }

    renderBreathingIntervention(now);
}

function stopBreathingIntervention() {
    trainingAnalytics.interventionActive = false;
    trainingAnalytics.promptActive = false;
    trainingAnalytics.lowFocusStreakMs = 0;
    trainingAnalytics.boostActive = true;
    trainingAnalytics.boostEndsAt = performance.now() + FOCUS_TRAINING.boostDurationMs;
    // Rescue pays forward: the flow ring refills faster for a while, so a
    // "分心 → 救返" arc still feels like progress rather than lost time.
    trainingAnalytics.chargeBoostUntil = performance.now() + 20000;
    hideBreathingIntervention(); // also releases the mist -> sun bursts back
    celebrateBoost();
}

// Make the post-breathing 100% boost FELT — it used to happen silently.
function celebrateBoost() {
    playCorrectSound();
    document.body.classList.add('boost-celebrate');

    // Study reading: the big centred flash would cover the reader, so show a
    // compact bottom cue instead (positioned clear of the reader by CSS).
    if (isStudyReading()) {
        setTimeout(() => document.body.classList.remove('boost-celebrate'), FOCUS_TRAINING.boostDurationMs);
        showTransientCue(langText('🌤 啲霧散喇！專注返嚟喇', '🌤 The mist has cleared. Your focus is back'), 3000);
        return;
    }

    const flash = document.getElementById('boost-flash');
    const flashText = document.getElementById('boost-flash-text');
    if (flash && flashText) {
        flashText.textContent = langText('🌤 啲霧散喇！之後 5 秒專注全滿，儲星會快啲', '🌤 The mist has cleared. Full focus for 5 seconds, and stars charge faster');
        flash.style.display = '';
        flash.classList.remove('is-in');
        void flash.offsetWidth; // restart CSS animation
        flash.classList.add('is-in');
    }
    setTimeout(() => {
        document.body.classList.remove('boost-celebrate');
        if (flash) flash.style.display = 'none';
    }, FOCUS_TRAINING.boostDurationMs);
}

// A full flow ring = one star: the discrete, countable "win" of training
// mode. Kept deliberately gentle — soft chime + ring pop, no siren lights.
function earnFlowStar() {
    trainingAnalytics.flowStars += 1;
    playStarSound();
    renderFlowCharge(true);
    const ring = document.getElementById('flow-ring');
    if (ring) {
        ring.classList.remove('star-pop');
        void ring.offsetWidth; // restart CSS animation
        ring.classList.add('star-pop');
    }

    // The payoff moment: a short glide (speed + FOV + bloom swell handled in
    // the game loop) plus a floating gold banner.
    trainingAnalytics.starGlideUntil = performance.now() + 2600;
    const banner = document.getElementById('star-banner');
    const bannerText = document.getElementById('star-banner-text');
    if (banner && bannerText) {
        bannerText.textContent = langText(
            `⭐ 專注星 +1！你穩定專注咗 ${Math.round(FLOW_CHARGE_MS / 1000)} 秒`,
            `⭐ Focus star +1! You held steady focus for ${Math.round(FLOW_CHARGE_MS / 1000)} seconds`
        );
        banner.style.display = '';
        banner.classList.remove('is-in');
        void banner.offsetWidth;
        banner.classList.add('is-in');
        setTimeout(() => {
            banner.classList.remove('is-in');
            setTimeout(() => { banner.style.display = 'none'; }, 500);
        }, 2200);
    }
}

// Charge-ring HUD. Cheap by construction: writes DOM only when the rounded
// percent or the star count actually changes.
function renderFlowCharge(force = false) {
    const host = document.getElementById('flow-ring');
    if (!host) return;
    const show = isTrainingMode() && isGameActive;
    const displayValue = show ? '' : 'none';
    if (host.style.display !== displayValue) host.style.display = displayValue;
    if (!show) return;

    const pct = Math.round(THREE.MathUtils.clamp(trainingAnalytics.flowCharge, 0, 1) * 100);
    const stars = trainingAnalytics.flowStars;
    if (!force && host.dataset.pct === String(pct) && host.dataset.stars === String(stars)) return;
    host.dataset.pct = String(pct);
    host.dataset.stars = String(stars);

    const fill = document.getElementById('flow-ring-fill');
    if (fill) fill.style.strokeDashoffset = String(FLOW_RING_CIRCUMFERENCE * (1 - pct / 100));
    const starsEl = document.getElementById('flow-ring-stars');
    if (starsEl && starsEl.textContent !== String(stars)) starsEl.textContent = String(stars);
    host.classList.toggle('is-nearly-full', pct >= 85);
}

function playStarSound() {
    // Gentle two-note chime (E5 -> A5), softer than the answer sounds.
    playTone(659.25, 'sine', 0.35);
    setTimeout(() => playTone(880, 'sine', 0.5), 130);
}

// --- Voyage card (live local chart) ---
// Draws the ACTUAL route curve in a window around the boat (left = behind,
// right = ahead), the boat at its true lateral position — so drifting
// off-course is visible on the chart — and the beacon buoys in view.
// Redrawn at ~4Hz; each redraw is ~20 trig samples and a few DOM writes.
const VOYAGE_WINDOW_BEHIND = 80;
const VOYAGE_WINDOW_AHEAD = 740;
const VOYAGE_SAMPLES = 20;
let voyageCardLastDraw = 0;

function voyageCardU(z, boatZ) {
    return 10 + ((boatZ + VOYAGE_WINDOW_BEHIND - z) / (VOYAGE_WINDOW_BEHIND + VOYAGE_WINDOW_AHEAD)) * 200;
}

function voyageCardV(x, centreX) {
    return THREE.MathUtils.clamp(42 + (x - centreX) * 0.3, 8, 76);
}

function renderVoyageCard(force = false) {
    const card = document.getElementById('voyage-card');
    if (!card) return;
    const show = isGameActive && !isStudyReading();
    const displayValue = show ? '' : 'none';
    if (card.style.display !== displayValue) card.style.display = displayValue;
    if (!show || !boat) return;

    const nowMs = performance.now();
    if (!force && nowMs - voyageCardLastDraw < 250) return;
    voyageCardLastDraw = nowMs;

    const boatZ = boat.position.z;
    // Centre the chart's lateral axis on the route a little ahead.
    const centreX = routeXAt(boatZ - 250);

    const route = document.getElementById('voyage-route');
    if (route) {
        let d = '';
        for (let i = 0; i <= VOYAGE_SAMPLES; i++) {
            const z = boatZ + VOYAGE_WINDOW_BEHIND - (i / VOYAGE_SAMPLES) * (VOYAGE_WINDOW_BEHIND + VOYAGE_WINDOW_AHEAD);
            d += (i === 0 ? 'M' : 'L')
                + voyageCardU(z, boatZ).toFixed(1) + ','
                + voyageCardV(routeXAt(z), centreX).toFixed(1);
        }
        route.setAttribute('d', d);
    }

    // Boat marker at its TRUE position: gap to the line = how far off-course.
    const boatDot = document.getElementById('voyage-boat');
    if (boatDot) {
        boatDot.setAttribute('cx', voyageCardU(boatZ, boatZ).toFixed(1));
        boatDot.setAttribute('cy', voyageCardV(boat.position.x, centreX).toFixed(1));
    }

    const stats = getVoyageStats(boatZ);
    const buoysInView = getBuoysInWindow(boatZ, VOYAGE_WINDOW_BEHIND, VOYAGE_WINDOW_AHEAD);
    const dotIds = ['voyage-dot-prev', 'voyage-dot-next', 'voyage-dot-after'];
    for (let i = 0; i < dotIds.length; i++) {
        const el = document.getElementById(dotIds[i]);
        if (!el) continue;
        const b = buoysInView[i];
        if (!b) {
            if (el.style.display !== 'none') el.style.display = 'none';
            continue;
        }
        if (el.style.display !== '') el.style.display = '';
        el.setAttribute('transform', `translate(${voyageCardU(b.z, boatZ).toFixed(1)}, ${voyageCardV(b.x, centreX).toFixed(1)})`);
        el.classList.toggle('is-next', b.state === 'idle' && b.index === stats.nextIndex);
        el.classList.toggle('is-after', b.state !== 'idle');
        const text = el.querySelector('text');
        if (text && text.textContent !== String(b.index)) text.textContent = String(b.index);
    }

    const nextLine = document.getElementById('voyage-next');
    if (nextLine) {
        nextLine.textContent = langText(
            `離下一個航標仲有 ${Math.max(0, Math.round(stats.distanceToNextM))} 米`,
            `Next beacon in ${Math.max(0, Math.round(stats.distanceToNextM))} m`
        );
    }
    const count = document.getElementById('voyage-count');
    if (count) count.textContent = `⚓ ${stats.passed}`;
}

// --- Voyage log (cumulative journey across all sessions) ---
// Each session stands alone (design decision 4b), but the journey adds up:
// total distance + derived lighthouse count give returning players a sense
// of an ongoing voyage. Local counter always; cloud sum wins when larger.
let voyageTotals = null;

async function loadVoyageTotals() {
    const local = getLocalVoyageLog();
    let distanceM = local.distanceM;
    try {
        const cloud = await getCumulativeCloudDistance();
        if (cloud !== null) distanceM = Math.max(cloud, local.distanceM);
    } catch (e) { /* local fallback */ }
    voyageTotals = { distanceM, stars: local.stars, sessions: local.sessions };
    renderVoyageLogLine();
}

function formatVoyageTotals() {
    if (!voyageTotals) return '';
    const km = voyageTotals.distanceM / 1000;
    const beacons = Math.floor(voyageTotals.distanceM / CHECKPOINT_SPACING);
    return langText(
        `累積 ${km.toFixed(1)} 公里 · ${beacons} 個航標`,
        `Total ${km.toFixed(1)} km · ${beacons} beacons`
    );
}

function renderVoyageLogLine() {
    const el = document.getElementById('voyage-log-line');
    if (!el) return;
    if (!voyageTotals || voyageTotals.distanceM < 1) {
        el.style.display = 'none';
        return;
    }
    el.style.display = '';
    el.textContent = `⛵ ${langText('航海日誌', 'Voyage log')}${langText('：', ': ')}${formatVoyageTotals()}`;
}

// A gentle "welcome back to your voyage" beat after the onboarding cue.
function showVoyageContinuationCue() {
    if (!voyageTotals || voyageTotals.distanceM < 100 || !isGameActive) return;
    const cue = document.getElementById('onboarding-cue');
    const cueText = document.getElementById('onboarding-cue-text');
    if (!cue || !cueText) return;
    cueText.textContent = `⛵ ${langText('繼續你嘅航程', 'Your voyage continues')} — ${formatVoyageTotals()}`;
    cue.style.display = '';
    cue.classList.remove('is-in');
    void cue.offsetWidth;
    cue.classList.add('is-in');
    setTimeout(() => {
        cue.classList.remove('is-in');
        setTimeout(() => { cue.style.display = 'none'; }, 600);
    }, 6000);
}

// Lighthouse checkpoint: soft harbour-bell + teal banner. Works in both
// modes (the route belongs to the world, stars belong to training).
function onCheckpointReached(event) {
    if (isLabMode()) return; // no bell or banner over the experiment
    trainingAnalytics.checkpointCount = event.passed;
    playCheckpointBell();
    const banner = document.getElementById('checkpoint-banner');
    const bannerText = document.getElementById('checkpoint-banner-text');
    if (banner && bannerText) {
        bannerText.textContent = langText(
            `⚓ 經過第 ${event.index} 個航標`,
            `⚓ Beacon ${event.index} passed`
        );
        banner.style.display = '';
        banner.classList.remove('is-in');
        void banner.offsetWidth;
        banner.classList.add('is-in');
        setTimeout(() => {
            banner.classList.remove('is-in');
            setTimeout(() => { banner.style.display = 'none'; }, 500);
        }, 2000);
    }
}

function playCheckpointBell() {
    // Two mellow triangle tones ~ a distant harbour bell.
    playTone(523.25, 'triangle', 0.5);
    setTimeout(() => playTone(783.99, 'triangle', 0.7), 170);
}

// Wordless-first onboarding beat: one line that explains the core mapping,
// shown as gameplay begins, auto-dismissed.
// A short bottom cue with custom text (reuses the onboarding-cue slot).
function showTransientCue(text, holdMs = 4000) {
    const cue = document.getElementById('onboarding-cue');
    const cueText = document.getElementById('onboarding-cue-text');
    if (!cue || !cueText) return;
    cueText.textContent = text;
    cue.style.display = '';
    cue.classList.remove('is-in');
    void cue.offsetWidth;
    cue.classList.add('is-in');
    setTimeout(() => {
        cue.classList.remove('is-in');
        setTimeout(() => { cue.style.display = 'none'; }, 600);
    }, holdMs);
}

function showOnboardingCue() {
    const cue = document.getElementById('onboarding-cue');
    const cueText = document.getElementById('onboarding-cue-text');
    if (!cue || !cueText) return;
    cueText.textContent = langText(
        '🚤 隻船會跟住你嘅專注行：專心，佢就行得又穩又快',
        '🚤 The boat follows your focus: stay focused and it sails fast and steady'
    );
    cue.style.display = '';
    cue.classList.remove('is-in');
    void cue.offsetWidth;
    cue.classList.add('is-in');
    setTimeout(() => {
        cue.classList.remove('is-in');
        setTimeout(() => { cue.style.display = 'none'; }, 600);
    }, 8000);
}

function updateTrainingAnalytics(deltaMs, effectiveFocus = focusLevel) {
    if (effectiveFocus >= FOCUS_TRAINING.stableThreshold) {
        trainingAnalytics.focusedTimeMs += deltaMs;

        // Flow charge (training only): sustained focus fills the ring; a
        // recent breathing rescue refills it faster so "分心→救返" also pays.
        if (isTrainingMode()) {
            const boost = performance.now() < trainingAnalytics.chargeBoostUntil
                ? RESCUE_CHARGE_MULTIPLIER
                : 1;
            trainingAnalytics.flowCharge += (deltaMs / FLOW_CHARGE_MS) * boost;
            if (trainingAnalytics.flowCharge >= 1) {
                trainingAnalytics.flowCharge = 0;
                earnFlowStar();
            }
        }
    }

    if (trainingAnalytics.recoveryPending) {
        trainingAnalytics.currentRecoveryMs += deltaMs;
        if (effectiveFocus >= FOCUS_TRAINING.recoveryThreshold) {
            trainingAnalytics.recoveryDurationsMs.push(trainingAnalytics.currentRecoveryMs);
            trainingAnalytics.recoveryPending = false;
            trainingAnalytics.currentRecoveryMs = 0;
        }
    } else if (effectiveFocus < FOCUS_TRAINING.lowThreshold) {
        trainingAnalytics.recoveryPending = true;
        trainingAnalytics.currentRecoveryMs = deltaMs;
    }

    if (effectiveFocus <= FOCUS_TRAINING.lowThreshold) {
        trainingAnalytics.lowFocusStreakMs += deltaMs;
    } else {
        trainingAnalytics.lowFocusStreakMs = 0;
    }

    // Silent sampling for the results dashboard (focus curve + halves compare).
    trainingAnalytics.sampleAccumulatorMs += deltaMs;
    if (trainingAnalytics.sampleAccumulatorMs >= FOCUS_SAMPLE_INTERVAL_MS) {
        trainingAnalytics.sampleAccumulatorMs = 0;
        if (trainingAnalytics.focusSamples.length < FOCUS_SAMPLE_CAP) {
            trainingAnalytics.focusSamples.push(Math.round(effectiveFocus));
        }
    }
}

// --- Precision Timing & Calibration ---
class PrecisionLoop {
    constructor(callback) {
        this.callback = callback;
        this.isRunning = false;
        this.lastTime = 0;
        this.accumulatedTime = 0;
        this.animationFrameId = null;
        this.stats = {
            fps: 0,
            delta: 0,
            elapsed: 0,
            lastFrameTime: 0
        };
    }

    start() {
        if (this.isRunning) return;
        this.isRunning = true;
        this.lastTime = performance.now();
        this.accumulatedTime = 0;
        this.loop();
    }

    stop() {
        this.isRunning = false;
        if (this.animationFrameId) {
            cancelAnimationFrame(this.animationFrameId);
        }
    }

    loop() {
        if (!this.isRunning) return;

        const now = performance.now();
        const delta = now - this.lastTime;
        this.lastTime = now;
        this.accumulatedTime += delta;

        // Update Stats
        this.stats.delta = delta;
        this.stats.elapsed = this.accumulatedTime;
        this.stats.fps = 1000 / delta;
        
        // Callback with high precision delta (ms)
        this.callback(delta, this.accumulatedTime);

        this.animationFrameId = requestAnimationFrame(() => this.loop());
    }
}

// --- Visual Test Panel ---
const TEST_PANEL = {
    active: false,
    el: null,
    testEl: null,
    targetSpeedKmh: 1.0, // 1 km/h
    pixelsPerMeter: 100, // 1m = 100px
    startTime: 0,
    logs: [],
    
    init() {
        if (this.el) return;
        
        // Create Panel
        this.el = document.createElement('div');
        this.el.id = 'precision-test-panel';
        this.el.style.cssText = `
            position: fixed;
            bottom: 20px;
            right: 20px;
            width: 300px;
            background: rgba(0,0,0,0.9);
            color: #0f0;
            font-family: monospace;
            padding: 10px;
            border: 1px solid #0f0;
            z-index: 9999;
            font-size: 11px;
            display: none;
            box-shadow: 0 0 10px rgba(0, 255, 0, 0.3);
        `;
        
        // Add Canvas for Graph
        this.el.innerHTML = '<div id="test-stats"></div><canvas id="test-graph" width="280" height="50" style="margin-top:5px; border:1px solid #333;"></canvas>';
        document.body.appendChild(this.el);

        // Create Test Object (The moving div)
        this.testEl = document.createElement('div');
        this.testEl.id = 'precision-test-object';
        this.testEl.style.cssText = `
            position: fixed;
            top: 50%;
            left: 0;
            width: 4px;
            height: 30px;
            background: #ff00ff;
            z-index: 9998;
            display: none;
            transform: translate3d(0, -50%, 0);
            box-shadow: 0 0 5px #ff00ff;
        `;
        document.body.appendChild(this.testEl);
    },

    toggle() {
        this.active = !this.active;
        if (this.active) {
            this.init();
            this.el.style.display = 'block';
            this.testEl.style.display = 'block';
            this.startTime = performance.now();
            this.logs = [];
        } else {
            if (this.el) this.el.style.display = 'none';
            if (this.testEl) this.testEl.style.display = 'none';
        }
    },

    update(deltaMs, totalDistanceMeters) {
        if (!this.active) return;

        // 1. Calculate Theoretical Position
        // Speed = 1 km/h = 1000m / 3600s = 1/3.6 m/s ~= 0.277778 m/s
        const now = performance.now();
        const testElapsedSec = (now - this.startTime) / 1000;
        const targetSpeedMs = this.targetSpeedKmh / 3.6;
        
        const theoreticalDistM = targetSpeedMs * testElapsedSec;
        const actualDistM = totalDistanceMeters; // From game engine
        
        const errorMm = (actualDistM - theoreticalDistM) * 1000;
        
        // 2. Visual Update (Pixel Displacement)
        // 1m = 100px
        const pixelPos = (theoreticalDistM % (window.innerWidth / this.pixelsPerMeter)) * this.pixelsPerMeter; 
        this.testEl.style.transform = `translate3d(${pixelPos}px, -50%, 0)`;

        // 3. Update Panel Stats
        const statsEl = this.el.querySelector('#test-stats');
        if (statsEl) {
            statsEl.innerHTML = `
                <strong>PRECISION TEST MODE</strong><br>
                Target Speed: ${this.targetSpeedKmh.toFixed(3)} km/h<br>
                Time: ${testElapsedSec.toFixed(3)} s<br>
                Dist (Theory): ${theoreticalDistM.toFixed(4)} m<br>
                Dist (Engine): ${actualDistM.toFixed(4)} m<br>
                Error: <span style="color: ${Math.abs(errorMm) > 1 ? 'red' : '#0f0'}">${errorMm.toFixed(4)} mm</span><br>
                Latency: ${(deltaMs * 1000).toFixed(0)} µs<br>
                FPS: ${(1000/deltaMs).toFixed(1)}
            `;
        }

        // 4. Update Graph (Error Curve)
        this.logs.push(errorMm);
        if (this.logs.length > 140) this.logs.shift(); // Keep last 140 frames

        const canvas = this.el.querySelector('#test-graph');
        if (canvas) {
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            ctx.beginPath();
            ctx.strokeStyle = '#0f0';
            ctx.lineWidth = 1;
            
            const midY = canvas.height / 2;
            const scaleY = 10; // 1mm = 10px height
            
            // Draw Zero Line
            ctx.strokeStyle = '#333';
            ctx.moveTo(0, midY);
            ctx.lineTo(canvas.width, midY);
            ctx.stroke();

            // Draw Error Line
            ctx.beginPath();
            ctx.strokeStyle = '#0f0';
            for (let i = 0; i < this.logs.length; i++) {
                const x = i * 2;
                const y = midY - (this.logs[i] * scaleY);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
    }
};

// --- Global Variables ---
let isConnected = false;
let isHeadsetConnected = false;
let isSimulationMode = false;
let eegModeActive = false;
let selectedInputMode = 'idle';
let eegConnectionState = 'idle';
let eegStatusDetail = 'Choose a mode to begin.';
let hasLiveEEGData = false;
let connectionWatchdogInterval = null;
let bridgeReconnectTimeoutId = null;
let lastEEGDataTime = 0;
// Last packet that carried a USABLE signal — this, not raw packet arrival, is
// what keeps the session clock running in EEG mode.
let lastValidEEGDataTime = 0;
let bridgeReconnectAttempts = 0;
let suppressBridgeAutoReconnect = false;
const MAX_BRIDGE_RECONNECT_ATTEMPTS = 12;
const LIVE_EEG_WAIT_TIMEOUT_MS = 18000;


let scene, camera, renderer, controls;
let mixer; // Animation Mixer
let water, boat;
let waterNormalTexture, foamTexture, splashTexture;
let boatParticles, particleGeometry, particleMaterial;
let particleData = []; // Store velocity/life for each particle

let islands = [];
let balloons = [];
let focusLevel = 50;
let boatSpeed = 0; // km/h
let boatDistance = 0; // Virtual distance traveled

// --- Helm state (heading physics) ---
// The boat holds a real heading. Focus = steering authority: a focused helm
// tracks the winding route; a distracted one wanders off on its own bearing.
let boatYaw = 0;             // radians; 0 = straight down -Z
let smoothedHelmFocus = 55;  // eased focus signal for speed/steering inertia
let wanderYawTarget = 0;     // the random bearing a distracted boat drifts to
let wanderTimerMs = 0;
let lastAppliedYawRate = 0;  // rad/s, for banking into turns
// Swell phase is INTEGRATED (phase += freq * dt), never computed as t*freq:
// the frequency shifts with speed/weather every frame, and t*freq would make
// the phase — and the hull — jump whenever it does.
let bobPhase = 0;
const _camOffset = new THREE.Vector3();
const _camTargetPos = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
// const clock = new THREE.Clock(); // REPLACED BY PRECISION LOOP
let isGameActive = false;
let questionBank = []; // Store batch of questions
let currentQuestionIndex = 0;
let isFetchingQuestion = false;
let fallbackQuestionCursor = loadFallbackQuestionCursor();
let trainingAnalytics = createTrainingAnalytics();
let activeGameSessionId = 0;
let startupTimeoutId = null;
let directionalLight, ambientLight; // Global lighting references
let loadingManager; // Asset Loading Manager
let envState = {
    targetFogColor: new THREE.Color(0xaaccff),
    targetFogDensity: 0.002,
    targetSunColor: new THREE.Color(0xfff0dd),
    targetSunIntensity: 2.0,
    targetAmbientColor: new THREE.Color(0xffffff),
    targetAmbientIntensity: 0.5,
    targetWaterColor: new THREE.Color(0x001e0f),
    targetSunDirection: new THREE.Vector3(50, 50, -50),
    targetExposure: 1.2, // Added exposure target
    targetRimIntensity: 0.0, // Added rim light target
    targetHemisphereIntensity: 0.0,
    targetCameraLightIntensity: 1.35,
    targetBoatEmissiveIntensity: 0.0,
    isTransitioning: false,
    transitionStartTime: 0,
    transitionDuration: 2000 // 2s transition
};
let cachedEnvMaps = {}; // Cache HDRIs


// Precision Timer Instance
const gameLoop = new PrecisionLoop((deltaMs, totalTimeMs) => {
    // This is the core update function called every frame
    // Allow loop to run even if game not active (for idle animations/water)
    // if (!isGameActive) return;

    // Quality ladder changes land here, at the frame boundary — never mid-frame.
    if (pendingQualityLevel !== null) {
        applyQualityLevel(pendingQualityLevel);
        pendingQualityLevel = null;
    }

    updateFpsMeter(deltaMs);

    // 1. Calculate Delta in Seconds (High Precision)
    const deltaSec = deltaMs / 1000;

    // 2. Logic Update
    updateGameLogic(deltaSec);

    // 2.1 Environment Transition Lerp
    if (envState.isTransitioning) {
        const now = performance.now();
        const progress = Math.min(1.0, (now - envState.transitionStartTime) / envState.transitionDuration);
        
        // Lerp Exposure
        if (renderer) {
            renderer.toneMappingExposure = THREE.MathUtils.lerp(renderer.toneMappingExposure, envState.targetExposure, 0.05);
        }

        // Lerp Fog
        if (scene.fog) {
            scene.fog.color.lerp(envState.targetFogColor, 0.05);
            scene.fog.density = THREE.MathUtils.lerp(scene.fog.density, envState.targetFogDensity, 0.05);
        }
        
        // Lerp Rim Light
        if (rimLight) {
             rimLight.intensity = THREE.MathUtils.lerp(rimLight.intensity, envState.targetRimIntensity, 0.05);
        }
        
        // Lerp Lights
        if (directionalLight) {
            directionalLight.color.lerp(envState.targetSunColor, 0.05);
            directionalLight.intensity = THREE.MathUtils.lerp(directionalLight.intensity, envState.targetSunIntensity, 0.05);
            directionalLight.position.lerp(envState.targetSunDirection, 0.02);
        }
        if (ambientLight) {
            ambientLight.color.lerp(envState.targetAmbientColor, 0.05);
            ambientLight.intensity = THREE.MathUtils.lerp(ambientLight.intensity, envState.targetAmbientIntensity, 0.05);
        }
        if (hemisphereLight) {
            hemisphereLight.intensity = THREE.MathUtils.lerp(hemisphereLight.intensity, envState.targetHemisphereIntensity, 0.05);
        }
        if (cameraLight) {
            cameraLight.intensity = THREE.MathUtils.lerp(cameraLight.intensity, envState.targetCameraLightIntensity, 0.06);
        }
        
        // Lerp Water
        if (water && water.material) {
            water.material.uniforms.sunColor.value.lerp(envState.targetSunColor, 0.05);
            water.material.uniforms.waterColor.value.lerp(envState.targetWaterColor, 0.05);
            
            // Sync water sun direction
            if (directionalLight) {
                water.material.uniforms.sunDirection.value.copy(directionalLight.position).normalize();
            }
        }

        if (boat) {
            boat.traverse((child) => {
                if (!child.isMesh || !child.material) return;
                const materials = Array.isArray(child.material) ? child.material : [child.material];
                materials.forEach((material) => {
                    if ('emissiveIntensity' in material) {
                        material.emissiveIntensity = THREE.MathUtils.lerp(
                            material.emissiveIntensity || 0,
                            envState.targetBoatEmissiveIntensity,
                            0.05
                        );
                    }
                });
            });
        }
        
        if (progress >= 1.0) {
            // Stop the transition once complete — otherwise this whole block
            // (boat.traverse + every light/water lerp) keeps running every frame
            // forever after the first theme switch, quietly costing FPS.
            envState.isTransitioning = false;
        }
    }

    // 2.2 Weather empathy (after the env lerp so weather has the final word)
    applyWeatherMood(deltaSec);

    // 3. Render

    if (renderer && scene && camera && !labRenderPaused) {
        // L2+ bypasses the composer (bloom) without tearing it down, so
        // stepping back up is instant and allocation-free.
        if (composer && !qualityBloomBypassed) {
            composer.render();
        } else {
            renderer.render(scene, camera);
        }
    }
});


// --- Helper: Fixed Width Digit Rendering ---
function updateDigitDisplay(element, text) {
    if (!element) return;
    
    // Only update if value changed to minimize DOM operations
    if (element.dataset.value === text) return;
    element.dataset.value = text;

    let html = '<div class="digit-row">';
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (/[0-9]/.test(char)) {
            html += `<span class="digit-box">${char}</span>`;
        } else if (/[.:]/.test(char)) {
            html += `<span class="digit-separator">${char}</span>`;
        } else {
            // Units (km, m, etc.) or spaces
            html += `<span class="digit-unit" style="margin-left: 2px;">${char}</span>`;
        }
    }
    html += '</div>';
    element.innerHTML = html;
}

// The portrait warning is driven purely by CSS media queries. Cache whether it
// is showing via matchMedia (updated on change/resize) so the per-frame pause
// check doesn't call getComputedStyle — that forces a synchronous style recalc
// every single frame, which measurably costs FPS.
let portraitBlockActive = false;
function updatePortraitBlockState() {
    try {
        portraitBlockActive =
            window.matchMedia('(orientation: portrait)').matches ||
            window.matchMedia('(max-aspect-ratio: 11/10) and (max-width: 900px)').matches;
    } catch (e) {
        portraitBlockActive = false;
    }
}
if (typeof window !== 'undefined' && window.matchMedia) {
    updatePortraitBlockState();
    ['(orientation: portrait)', '(max-aspect-ratio: 11/10) and (max-width: 900px)'].forEach((q) => {
        const mq = window.matchMedia(q);
        (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener?.bind(mq))?.(updatePortraitBlockState);
    });
    window.addEventListener('resize', updatePortraitBlockState);
    window.addEventListener('orientationchange', updatePortraitBlockState);
}

function updateGameLogic(delta) {
    // Check Pause Conditions
    let shouldPause = false;

    // Condition 1: Question missing but waiting
    if (isWaitingForQuestions) shouldPause = true;

    // Condition 2: Screen issue (portrait warning) — cached, no per-frame reflow.
    if (portraitBlockActive) {
        shouldPause = true;
    }
    
    // Condition 2b: in-game settings panel is open
    if (settingsPauseActive) shouldPause = true;

    // Condition 3: no USABLE EEG in EEG mode. Packets alone are not enough —
    // a headset that has slipped off keeps streaming attention 0 at signal 0,
    // which used to let the timer run and bank the whole stretch as
    // "distracted". Only a reading with usable signal quality keeps time.
    if (selectedInputMode === 'eeg' && typeof eegModeActive !== 'undefined' && eegModeActive) {
        if (Date.now() - lastValidEEGDataTime > 2000) {
            shouldPause = true;
        }
    }

    if (selectedInputMode === 'simulation' && CONFIG.focusSource === 'camera-ready') {
        const cameraTracking = getCameraTrackingStatus();
        if (!cameraTracking.streamActive || !cameraTracking.modelReady || !cameraTracking.isPredicting) {
            focusLevel = 0;
            shouldPause = true;
            setEEGConnectionState('warning', langText('相機停咗，計時暫停。請重新允許相機，或者返去相機畫面。', 'The camera has stopped, so the timer is paused. Allow the camera again, or go back to the camera view.'));
        } else if (!cameraTracking.hasFace && !cameraTracking.faceRecentlySeen) {
            focusLevel = 0;
            shouldPause = true;
            setEEGConnectionState('warning', langText('相機見唔到你塊面，計時暫停。請返入鏡頭範圍。', 'The camera cannot see your face, so the timer is paused. Please move back into view.'));
        } else if (!cameraTracking.hasFace && cameraTracking.faceRecentlySeen) {
            setEEGConnectionState('simulation', langText('重新搵緊你塊面，專注分數會暫時保持住。', 'Finding your face again. Your focus score is held for a moment.'));
        }
    }

    const now = performance.now();
    const externalPause = shouldPause;
    const effectiveFocusLevel = getEffectiveFocusLevel(now);

    if (trainingAnalytics.boostActive && now >= trainingAnalytics.boostEndsAt) {
        trainingAnalytics.boostActive = false;
    }

    if (trainingAnalytics.interventionActive) {
        if (now >= trainingAnalytics.interventionEndsAt) {
            stopBreathingIntervention();
        } else {
            renderBreathingIntervention(now);
            shouldPause = true;
        }
    }

    // Weather + golden hour follow the mind every frame (both handle their
    // own hold/idle states internally).
    updateWeatherTarget(effectiveFocusLevel);
    updateGoldenMoment(delta * 1000);

    // Experiment mode never shows the breathing prompt or the guided-breathing
    // pause: either would stop the test and lift the focus reading.
    if (isGameActive && !externalPause && !trainingAnalytics.interventionActive && !isLabMode()) {
        updateTrainingAnalytics(delta * 1000, effectiveFocusLevel);

        if (
            effectiveFocusLevel <= FOCUS_TRAINING.lowThreshold &&
            trainingAnalytics.lowFocusStreakMs >= FOCUS_TRAINING.promptDelayMs &&
            now < trainingAnalytics.interventionCooldownUntil
        ) {
            showBreathingPrompt(langText('慢慢呼吸，將視線帶返嚟畫面中間。', 'Breathe slowly and bring your eyes back to the middle of the screen.'));
            trainingAnalytics.promptActive = true;
        } else if (
            effectiveFocusLevel <= FOCUS_TRAINING.lowThreshold &&
            trainingAnalytics.lowFocusStreakMs >= FOCUS_TRAINING.promptDelayMs
        ) {
            showBreathingPrompt(langText('專心留意呼吸。如果專注未回升，就會開始呼吸練習。', 'Pay attention to your breathing. If your focus does not come back, a breathing exercise will start.'));
            trainingAnalytics.promptActive = true;
        } else if (trainingAnalytics.promptActive) {
            hideBreathingPrompt();
            trainingAnalytics.promptActive = false;
        }

        if (
            trainingAnalytics.lowFocusStreakMs >= FOCUS_TRAINING.triggerDurationMs &&
            now >= trainingAnalytics.interventionCooldownUntil
        ) {
            startBreathingIntervention(now);
            shouldPause = true;
        }
    } else if (!trainingAnalytics.interventionActive) {
        trainingAnalytics.lowFocusStreakMs = 0;
        if (trainingAnalytics.promptActive) {
            hideBreathingPrompt();
            trainingAnalytics.promptActive = false;
        }
    }

    CONFIG.isPaused = shouldPause;

    if (CONFIG.isPaused) {
        renderFocusTelemetry(0);
    } else {
        renderFocusTelemetry(effectiveFocusLevel);
    }

    // 0. Flow State Logic
    // Dual-axis flow (Real EEG only): "focused AND relaxed". In Simulation/
    // camera modes there is no meditation signal, so the single-axis rule
    // stays unchanged.
    const meditationOk = !(selectedInputMode === 'eeg' && latestEEG.meditation !== null)
        || latestEEG.meditation >= MEDITATION_FLOW_THRESHOLD;
    const isFlowState = (focusLevel > 80 && CONFIG.streak >= 3 && meditationOk);
    if (isFlowState) {
        document.body.classList.add('flow-state-mode');
    } else {
        document.body.classList.remove('flow-state-mode');
    }

    // 1. Update Speed Logic
    updateSpeedVisuals(delta);
    
    // 2. Boat Movement (Forward along -Z)
    // 1 unit = 1 meter approx. 110 km/h ~= 30 m/s.
    let speedMPS = boatSpeed / 3.6; 
    
    // FORCE IDLE IF GAME NOT ACTIVE (Cinematic Waiting)
    if (!isGameActive || CONFIG.isPaused) {
        speedMPS = 0;
    }

    // OVERRIDE FOR TEST MODE
    if (TEST_PANEL.active) {
        boatSpeed = TEST_PANEL.targetSpeedKmh;
        speedMPS = boatSpeed / 3.6;
    }

    // Flow State Boost / star-glide payoff (short reward burst after a star)
    const starGlideActive = now < (trainingAnalytics.starGlideUntil || 0);
    if (isFlowState || starGlideActive) {
        speedMPS *= starGlideActive ? 1.25 : 1.2;
        camera.fov = THREE.MathUtils.lerp(camera.fov, 65, 0.05);
    } else {
        camera.fov = THREE.MathUtils.lerp(camera.fov, 55, 0.05);
    }
    camera.updateProjectionMatrix();

    // Flow-state visual payoff: bloom swells while in flow, settles smoothly
    // after. Only runs when post-processing exists (perf profile permitting).
    if (bloomPassRef) {
        bloomPassRef.strength = THREE.MathUtils.lerp(
            bloomPassRef.strength,
            (isFlowState || starGlideActive) ? BLOOM_FLOW_STRENGTH : BLOOM_BASE_STRENGTH,
            0.04
        );
    }

    const moveDist = speedMPS * delta; 
    
    // Update Stats
    if (isGameActive) {
        if (!CONFIG.isPaused) {
            CONFIG.totalDistance += moveDist;
            CONFIG.accumulatedPlayTime = (CONFIG.accumulatedPlayTime || 0) + (delta * 1000);
            
            // TEST PANEL UPDATE
            TEST_PANEL.update(delta * 1000, CONFIG.totalDistance);

            if (isTrainingMode() && CONFIG.accumulatedPlayTime >= getTrainingSessionDurationMs()) {
                CONFIG.gameEndTime = performance.now();
                isGameActive = false;
                showResults();
            }
        }

        // Update DOM - Throttled for readability and performance (User request: ~20ms interval)
        const hudNow = performance.now();
        if (!CONFIG.lastHUDUpdate || hudNow - CONFIG.lastHUDUpdate > 20) {
            CONFIG.lastHUDUpdate = hudNow;

            renderFlowCharge();
            renderVoyageCard();
            updateStudyReader();

            const distEl = document.getElementById('distance-value');
            if (distEl) {
                let distText = "";
                if (CONFIG.totalDistance > 1000) {
                    distText = (CONFIG.totalDistance / 1000).toFixed(2) + " km"; // 2 decimals for km
                } else {
                    distText = CONFIG.totalDistance.toFixed(1) + " m"; // 1 decimal for m
                }
                updateDigitDisplay(distEl, distText);
            }
            
            // Update Time
            const timeEl = document.getElementById('play-time-value');
            const trainingCountdownEl = document.getElementById('training-countdown-value');
            const trainingCountdownDisplay = document.getElementById('training-countdown-display');
            if (isTrainingMode()) {
                if (trainingCountdownEl) {
                    const remainingMs = Math.max(0, getTrainingSessionDurationMs() - (CONFIG.accumulatedPlayTime || 0));
                    const countdownText = GAME_STATS.formatTime(remainingMs).substring(0, 5);
                    const remainingRatio = getTrainingSessionDurationMs() > 0 ? remainingMs / getTrainingSessionDurationMs() : 1;
                    if (trainingCountdownDisplay) {
                        trainingCountdownDisplay.classList.toggle('is-critical', remainingRatio <= 0.2);
                    }
                    if (CONFIG.isPaused) {
                        trainingCountdownEl.innerHTML = `<span class="material-symbols-outlined pause-icon" style="font-size: 1.1em; vertical-align: text-bottom; margin-right: 4px; color: inherit; text-shadow: inherit;">pause_circle</span>${countdownText}`;
                    } else {
                        updateDigitDisplay(trainingCountdownEl, countdownText);
                    }
                }
            } else if (timeEl) {
                const timeText = GAME_STATS.formatTime(CONFIG.accumulatedPlayTime || 0).substring(0, 5); // mm:ss only for HUD
                if (CONFIG.isPaused) {
                    timeEl.innerHTML = `<span class="material-symbols-outlined pause-icon" style="font-size: 1.1em; vertical-align: text-bottom; margin-right: 4px; color: #FFD700; text-shadow: 0 0 10px rgba(255, 215, 0, 0.5);">pause_circle</span>` + timeText;
                } else {
                    updateDigitDisplay(timeEl, timeText);
                }
            }
        }
    }
    
    // Study reading phase: no hull in the water — skip helm physics, wake,
    // voyage and chase-camera work. The quiz phase sails like challenge mode.
    // The sea/sky/weather below still follow focus in every phase.
    if (boat && !isStudyReading()) {
        // --- Helm: heading physics ---
        // Steering authority comes from focus. Focused: the helm answers and
        // the boat tracks the winding route. Distracted: the helm goes light
        // and the boat wanders off on a random bearing of its own (softly
        // walled so it never sails to the horizon). Turn rate is limited —
        // boats lean into turns, they do not snap.
        let dx = 0;
        let dz = -moveDist;
        if (moveDist > 0.0001) {
            const routeAheadZ = boat.position.z - 60;
            const desiredYaw = Math.atan2(routeXAt(routeAheadZ) - boat.position.x, 60);

            wanderTimerMs -= delta * 1000;
            if (wanderTimerMs <= 0) {
                wanderTimerMs = 2600 + Math.random() * 2200;
                wanderYawTarget = (Math.random() * 2 - 1) * 0.5;
            }
            const offTrack = boat.position.x - routeXAt(boat.position.z);
            const wallPull = THREE.MathUtils.clamp(-offTrack / 70, -1, 1) * 0.5;
            const wanderYaw = THREE.MathUtils.clamp(wanderYawTarget + wallPull, -0.65, 0.65);

            const steerAuthority = THREE.MathUtils.clamp(
                (smoothedHelmFocus - FOCUS_TRAINING.lowThreshold) /
                Math.max(1, FOCUS_TRAINING.stableThreshold + 15 - FOCUS_TRAINING.lowThreshold),
                0, 1
            );
            const goalYaw = THREE.MathUtils.lerp(wanderYaw, desiredYaw, steerAuthority);

            const maxTurn = (0.22 + 0.33 * steerAuthority) * delta;
            const yawStep = THREE.MathUtils.clamp(goalYaw - boatYaw, -maxTurn, maxTurn);
            boatYaw += yawStep;
            lastAppliedYawRate = delta > 0 ? yawStep / delta : 0;

            dx = Math.sin(boatYaw) * moveDist;
            dz = -Math.cos(boatYaw) * moveDist;
            boat.position.x += dx;
            boat.position.z += dz;
        } else {
            dx = 0;
            dz = 0;
            lastAppliedYawRate = 0;
        }

        // Voyage route: lane follow, beacon/bird animation, checkpoint pass.
        const checkpointEvent = updateVoyage({
            boatZ: boat.position.z,
            elapsedMs: now,
            deltaSec: delta,
            active: isGameActive && !CONFIG.isPaused
        });
        if (checkpointEvent) onCheckpointReached(checkpointEvent);

        // Update wake / splash effects
        updateParticles(delta, speedMPS);


        // Update Water Position
        if (water) water.position.z = boat.position.z;

        // Camera keeps pace with the hull's displacement; the chase lerp in
        // the physics section below does the framing.
        if (controls) {
            camera.position.x += dx;
            camera.position.z += dz;
            controls.target.x += dx;
            controls.target.z += dz;

            // Clamp Camera Y (Seabed Collision Protection)
            if (camera.position.y < 1.0) camera.position.y = 1.0;

            controls.update();
        }
    }

    // 3. Water Logic
    // Smoothed focus keeps the sea state from stepping with the raw signal.
    const inverseFocus = 100 - smoothedHelmFocus;
    const waveIntensity = THREE.MathUtils.clamp(inverseFocus / 100, 0, 1);
    
    // Update Water Uniforms - RESTORED: Wave Undulation
    if (water) {
        // Base Flow
        water.material.uniforms['time'].value += delta;
        
        // Speed Influence (Gentle)
        // Only increase time speed slightly, do NOT change distortionScale aggressively
        const maxSpeedMPS = CONFIG.MAX_SHIP_SPEED / 3.6;
        const speedRatio = Math.min(speedMPS / maxSpeedMPS, 1.0);
        const flowSpeed = 0.9 + speedRatio * 0.85; 
        water.material.uniforms['time'].value += delta * (flowSpeed - 1.0); // Add extra flow
        const targetDistortion = THREE.MathUtils.clamp(3.4 + waveIntensity * 3.4 + (1 - speedRatio) * 1.1, 3.4, 7.2);
        water.material.uniforms['distortionScale'].value = THREE.MathUtils.lerp(
            water.material.uniforms['distortionScale'].value,
            targetDistortion,
            0.04
        );
    }

    if (boat && !isStudyReading()) {
        // 4. Boat Physics (SPEEDBOAT REALISM)
        const timeVal = performance.now() / 1000;
        const maxSpeedMPS = CONFIG.MAX_SHIP_SPEED / 3.6;
        const speedFactor = Math.min(speedMPS / maxSpeedMPS, 1.0);
        
        // --- Float Height ---
        // Slow speed rides lower, fast speed planes a little higher.
        const targetLift = 1.08 + speedFactor * 0.46 - waveIntensity * 0.1; 
        
        // --- Bobbing ---
        // Gentler, slower swell; low speed + low focus still roughen the water,
        // but a multi-tonne hull shouldn't hop. Phase is integrated so changing
        // sea state never causes a vertical jump (see bobPhase note).
        const bobAmplitude = 0.09 + waveIntensity * 0.2 + (1.0 - speedFactor) * 0.05;
        const bobFreq = 0.95 + waveIntensity * 0.85 + speedFactor * 0.7;
        bobPhase += bobFreq * delta;
        const bobbing = Math.sin(bobPhase) * bobAmplitude;
        const secondaryHeave = Math.sin(timeVal * 0.65 + 1.2) * (0.04 + waveIntensity * 0.06);

        const targetY = THREE.MathUtils.clamp(targetLift + bobbing + secondaryHeave, 0.88, 1.78);
        boat.position.y = THREE.MathUtils.lerp(boat.position.y, targetY, 0.06);

        // --- Yaw ---
        // The hull faces its true heading (rotation.y = -yaw by convention).
        boat.rotation.y = THREE.MathUtils.lerp(boat.rotation.y, -boatYaw, 0.12);

        // --- Roll ---
        // Wave wobble + banking into turns (lean follows the applied yaw rate).
        const rollAmp = 0.016 + waveIntensity * 0.06 + (1.0 - speedFactor) * 0.02;
        const rollWobble =
            Math.sin(timeVal * 0.92) * rollAmp +
            Math.sin(timeVal * 1.9 + 0.8) * rollAmp * 0.32;
        const bank = THREE.MathUtils.clamp(-lastAppliedYawRate * 1.8, -0.13, 0.13) * speedFactor;

        boat.rotation.z = THREE.MathUtils.lerp(boat.rotation.z, rollWobble + bank, 0.04);

        // --- Pitch ---
        // Mild bow-up posture at speed, extra lift while actively accelerating
        // (throttle squat), rough low-focus water increases pitch swing.
        // wavePitch shares the integrated bobPhase (same swell, no phase jumps).
        const accelPitch = THREE.MathUtils.clamp((targetSpeed - boatSpeed) / 40, -1, 1) * 0.045;
        const pitchCurve = Math.sin(speedFactor * Math.PI / 2) * 0.105 + accelPitch - waveIntensity * 0.012;
        const wavePitch = Math.cos(bobPhase) * (0.010 + waveIntensity * 0.014);
        boat.rotation.x = THREE.MathUtils.lerp(boat.rotation.x, pitchCurve + wavePitch, 0.04);

        // 5. Chase camera: aims at the hull and partially follows its heading
        // so upcoming bends stay readable. Distance auto-scales with viewport
        // aspect so the boat holds a consistent ~65% of the frame everywhere.
        const aspect = window.innerWidth / Math.max(1, window.innerHeight);
        const frameScale = THREE.MathUtils.clamp(1.78 / aspect, 0.95, 1.6);
        _camOffset.set(17, 11.5, 38).multiplyScalar(frameScale * cameraDistanceScale);
        _camOffset.applyAxisAngle(_upAxis, -boatYaw * 0.8);
        _camTargetPos.copy(boat.position).add(_camOffset);
        camera.position.lerp(_camTargetPos, 0.06);

        _lookTarget.set(boat.position.x, boat.position.y + 3.4, boat.position.z - 2);
        controls.target.lerp(_lookTarget, 0.08);
        controls.update();
        
        // 6. Rim Light Follow (Night Mode)
        if (rimLight) {
            // Position relative to boat: Behind (+Z) and Above (+Y)
            rimLight.position.copy(boat.position).add(new THREE.Vector3(0, 30, -50));
            rimLight.target.position.copy(boat.position);
        }
    }
    
    // Update Day/Night Cycle
    // updateDayNightCycle(); // DISABLED
    
    // Mixer update
    if (mixer) mixer.update(delta);
}
const uiContainer = document.getElementById('ui-container');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const displayUsername = document.getElementById('display-username');

// --- Initialization ---
// Note: initApp is called at the end of the file

function initApp() {
    console.log("Initializing App v1.4 (Routing Refactor)...");
    
    // Initialize Router
    ROUTER.init();
    updateModeStatusUI();
    updateModeSelectionHelper(
        'Choose Input',
        'Real EEG searches only after confirmation. Camera Mode reads focus from your webcam, on-device.'
    );

    // Remove Initial Loader (but keep it if we are going straight to game and it needs assets? No, just remove it here, and if game needs more, game will show its own)
    // User requested "Second waiting screen added after completion... otherwise user thinks it crashed".
    // This implies we should keep the loader until everything is ready.
    setTimeout(() => {
        const loader = document.getElementById('initial-loader');
        // Only hide if we are NOT going straight to game logic which might need it.
        // If hash is #game, initGameSession will handle hiding it after questions load.
        if (loader && window.location.hash !== '#game') {
             loader.style.opacity = '0';
             loader.style.transition = 'opacity 0.5s ease';
             setTimeout(() => {
                 loader.style.display = 'none';
             }, 500);
        }
    }, 500);

    try {
        setupLandingPage();
    } catch(e) { console.error("Error in setupLandingPage:", e); }
    
    try {
        initAudio();
    } catch(e) { console.error("Error in initAudio:", e); }

    try {
        setupAuthListeners();
    } catch(e) { console.error("Error in setupAuthListeners:", e); }

    try {
        setupLanguageListeners();
    } catch(e) { console.error("Error in setupLanguageListeners:", e); }

    try {
        setupThemeListeners();
    } catch(e) { console.error("Error in setupThemeListeners:", e); }

    try {
        setupGameListeners();
    } catch(e) { console.error("Error in setupGameListeners:", e); }

    try {
        setupDashboard();
    } catch(e) { console.error("Error in setupDashboard:", e); }
    
    // Check for saved lang
    const savedLang = localStorage.getItem('game_lang') || 'hk';
    switchLanguage(savedLang);

    // Check for saved user (simple mock session)
    const savedUser = localStorage.getItem('current_user');
    if (savedUser) {
        CONFIG.currentUser = savedUser;
        if(document.getElementById('username')) {
            document.getElementById('username').value = savedUser;
        }
        if(document.getElementById('display-username')) {
            document.getElementById('display-username').textContent = savedUser;
        }
    }
}

// --- Theme System ---
function setupThemeListeners() {
    const toggleBtn = document.getElementById('theme-toggle');
    if (!toggleBtn) return;
    
    // Check saved theme
    const savedTheme = localStorage.getItem('theme') || 'dark';
    if (savedTheme === 'light') {
        document.body.classList.add('light-mode');
        toggleBtn.textContent = '🌙';
    }
    
    // Initial Environment Set
    // Wait for scene to be ready (it might not be init yet if this runs before init3DScene)
    // But init3DScene calls setupEnvironment which uses defaults.
    // We should trigger a switch if needed after init.
    // REMOVED: Redundant and causes potential race conditions.
    // init3DScene now handles initial state instantly.
    // setTimeout(() => {
    //    if (scene) switchEnvironment(savedTheme === 'light' ? 'day' : 'night');
    // }, 1000);

    toggleBtn.addEventListener('click', () => {
        document.body.classList.toggle('light-mode');
        const isLight = document.body.classList.contains('light-mode');
        localStorage.setItem('theme', isLight ? 'light' : 'dark');
        toggleBtn.textContent = isLight ? '🌙' : '☀️';
        
        // Trigger 3D Environment Switch
        switchEnvironment(isLight ? 'day' : 'night');

        // Adjust BGM Volume
        if (SOUNDS.bgmNature) {
            SOUNDS.bgmNature.volume = isLight ? 0.6 : 0.2; // Louder in day, quieter at night
        }
    });
}

// --- Scroll to Reference Helper ---
window.scrollToRef = function(id) {
    const el = document.getElementById(id);
    if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Highlight effect
        el.style.backgroundColor = 'rgba(255, 255, 0, 0.2)';
        setTimeout(() => {
            el.style.backgroundColor = 'transparent';
        }, 2000);
    }
};

// --- Dashboard Visualization (Real-like Data) ---
function setupDashboard() {
    // Note: The previous chart logic is now replaced by the static DataPanel in HTML
    // However, if we want to keep some charts as "Visual Decor" inside the cards or elsewhere,
    // we can re-enable them. For now, the user requested a COMPLETE OVERHAUL of the panel
    // to show "Detailed text + Exact Value".
    // So we will disable the old chart injection logic to avoid conflicts or empty divs if they are gone.
    
    const lineChart = document.querySelector('.line-chart');
    if (lineChart) {
        // ... (Old logic omitted for brevity, but won't run if element missing)
    }
}

// --- Auth System (Mock) ---
function setupAuthListeners() {
    // Switch between Login/Register
    document.getElementById('link-to-register').addEventListener('click', (e) => {
        e.preventDefault();
        loginForm.style.display = 'none';
        registerForm.style.display = 'block';
    });

    document.getElementById('link-to-login').addEventListener('click', (e) => {
        e.preventDefault();
        registerForm.style.display = 'none';
        loginForm.style.display = 'block';
    });

    // Login Action
    document.getElementById('btn-login').addEventListener('click', () => {
        const username = document.getElementById('username').value;
        if (username) {
            loginUser(username);
        } else {
            alert("Please enter a username");
        }
    });

    // Register Action
    document.getElementById('btn-register').addEventListener('click', () => {
        const username = document.getElementById('reg-username').value;
        if (username) {
            // In a real app, we would send to backend. Here we just "log them in"
            alert("Account created! Logging in...");
            loginUser(username);
        }
    });

    // Logout
    document.getElementById('btn-logout').addEventListener('click', () => {
        if(confirm("Are you sure you want to logout? Progress will be lost.")) {
            CONFIG.currentUser = null;
            localStorage.removeItem('current_user');
            
            leaveEEGMode();
            
            ROUTER.navigate('#home');
            window.location.reload(); // Reload to clear GL context
        }
    });
    
    // Back to Login from Difficulty
    const btnBackLogin = document.getElementById('btn-back-login');
    if (btnBackLogin) {
        btnBackLogin.addEventListener('click', () => {
            // Go back to mode selection
            document.getElementById('difficulty-screen').style.display = 'none';
            document.getElementById('mode-selection-screen').style.display = 'flex';
        });
    }

    // Mode Selection Actions
    const btnModeEeg = document.getElementById('btn-mode-eeg');
    const btnModeSim = document.getElementById('btn-mode-sim');
    const btnBackMode = document.getElementById('btn-back-mode');
    
    if (btnModeEeg) {
        btnModeEeg.addEventListener('click', async () => {
            try {
                const confirmed = window.confirm('確認頭帶已戴好、藍燈正常，並準備開始搜尋已配對的 MindWave Mobile 2？');
                if (!confirmed) return;

                selectedInputMode = 'eeg';
                eegModeActive = true;
                isSimulationMode = false;
                if (focusInterval) clearInterval(focusInterval);
                resetFocusTelemetry(true);
                updateModeSelectionHelper(
                    'Real EEG Armed',
                    'Searching your paired MindWave.'
                );
                setEEGConnectionState('searching', 'Searching your paired MindWave and opening the local EEG bridge...');
                updateSimulationHint();
                const connected = await connectBLE();
                if (connected) {
                    document.getElementById('mode-selection-screen').style.display = 'none';
                    document.getElementById('difficulty-screen').style.display = 'flex';
                    setEEGConnectionState('connected', 'Bridge connected. Waiting for live MindWave packets.');
                } else {
                    setEEGConnectionState('error', 'Unable to reach the local EEG bridge. Make sure the launcher is still running.');
                }
            } catch (err) {
                console.error("BLE Connection Error:", err);
                setEEGConnectionState('error', String(err?.message || err));
            }
        });
    }

    if (btnModeSim) {
        btnModeSim.addEventListener('click', () => {
            selectedInputMode = 'simulation';
            leaveEEGMode();
            selectedInputMode = 'simulation';
            updateModeSelectionHelper(
                'Camera Ready',
                'Using local focus values.'
            );
            enterSimulationMode();
            document.getElementById('mode-selection-screen').style.display = 'none';
            document.getElementById('difficulty-screen').style.display = 'flex';
        });
    }

    if (btnBackMode) {
        btnBackMode.addEventListener('click', () => {
            leaveEEGMode();
            selectedInputMode = 'idle';
            CONFIG.currentUser = null;
            localStorage.removeItem('current_user');
            ROUTER.navigate('#login');
        });
    }

    // Restart
    const btnRestart = document.getElementById('btn-restart');
    if (btnRestart) {
        btnRestart.addEventListener('click', () => {
            // Go back to difficulty select
            ROUTER.navigate('#login'); 
        });
    }

    // Back Home Result
    const btnHomeRes = document.getElementById('btn-home');
    if (btnHomeRes) {
        btnHomeRes.addEventListener('click', () => {
             leaveEEGMode();
             selectedInputMode = 'idle';
             ROUTER.navigate('#home');
        });
    }
}

function loginUser(username) {
    CONFIG.currentUser = username;
    localStorage.setItem('current_user', username);
    const displayUsernameEl = document.getElementById('display-username');
    if (displayUsernameEl) {
        displayUsernameEl.textContent = username;
    }
    
    // Refresh view to show difficulty
    ROUTER.handleRoute();
}

function showTransitionLoader(message = '') {
    const loader = document.getElementById('transition-loader');
    if (!loader) return;
    const textEl = loader.querySelector('.loading-text');
    if (textEl && message) textEl.textContent = message;
    loader.style.display = 'flex';
    requestAnimationFrame(() => {
        loader.style.opacity = '1';
    });
}

function hideTransitionLoader() {
    const loader = document.getElementById('transition-loader');
    if (!loader) return;
    loader.style.opacity = '0';
    setTimeout(() => {
        loader.style.display = 'none';
    }, 260);
}

// Expose to global scope for HTML onclick
window.startGameWithDifficulty = function(level) {
    CONFIG.difficulty = level;
    showTransitionLoader(langText('準備緊場景…', 'Getting the scene ready…'));
    
    // Small delay to allow loader to render before heavy lifting
    requestAnimationFrame(() => {
        // Navigate to game route
        ROUTER.navigate('#game');
    });
}

// Real EEG only: wait until a usable reading is flowing before the countdown.
// Resolves immediately for simulation/camera, and gives up after a while so a
// stubborn headset can never trap the operator on a black screen — the session
// then starts anyway and simply pauses until contact returns.
const EEG_READY_WAIT_MS = 30000;
function waitForUsableEEG(timeoutMs = EEG_READY_WAIT_MS) {
    if (selectedInputMode !== 'eeg') return Promise.resolve(true);

    const usable = () => Date.now() - lastValidEEGDataTime < 2000;
    if (usable()) return Promise.resolve(true);

    const overlayText = document.getElementById('countdown-text');
    const startedAt = Date.now();
    return new Promise((resolve) => {
        const tick = setInterval(() => {
            if (usable()) {
                clearInterval(tick);
                resolve(true);
                return;
            }
            if (overlayText) {
                const sig = Math.round(latestEEG.signal || 0);
                overlayText.classList.add('countdown-waiting');
                overlayText.textContent = latestEEG.attention > 0 || sig >= EEG_MIN_USABLE_SIGNAL
                    ? langText(`等緊訊號穩定…（${sig}%）`, `Waiting for a steady signal… (${sig}%)`)
                    : langText('請戴好頭帶：感應器貼緊額頭，耳夾夾住耳珠', 'Put the headband on: sensor flat on the forehead, clip on the earlobe');
            }
            if (Date.now() - startedAt >= timeoutMs) {
                clearInterval(tick);
                resolve(false);
            }
        }, 400);
    }).then((ok) => {
        if (overlayText) {
            overlayText.classList.remove('countdown-waiting');
            overlayText.textContent = '';
        }
        return ok;
    });
}

function startCountdown(onComplete) {
    const overlay = document.getElementById('game-countdown');
    const text = document.getElementById('countdown-text');
    
    if (!overlay || !text) {
        if (onComplete) onComplete();
        return;
    }

    overlay.style.display = 'flex';
    
    // Disable transition for instant appearance (prevent "bright flash" of undimmed scene)
    overlay.style.transition = 'none';
    // Force reflow
    void overlay.offsetWidth;
    
    overlay.classList.add('active');
    
    // Restore transition for fade out later
    requestAnimationFrame(() => {
        overlay.style.transition = '';
    });

    let count = 3;
    animateCountdownStep(text, count, 1);

    const interval = setInterval(() => {
        count--;
        if (count > 0) {
            animateCountdownStep(text, count, 1);
        } else if (count === 0) {
            animateCountdownStep(text, CONFIG.currentLang === 'hk' ? '開始' : 'GO!', 1.08);
        } else {
            clearInterval(interval);
            overlay.classList.remove('active');
            setTimeout(() => {
                overlay.style.display = 'none';
                text.style.transform = 'scale(0.92)';
                text.style.opacity = '1';
                text.style.filter = 'drop-shadow(0 0 18px rgba(56, 189, 248, 0.2))';
                if (onComplete) onComplete();
            }, 320);
        }
    }, 1000);
}

function animateCountdownStep(textNode, value, scale = 1) {
    if (!textNode) return;
    textNode.style.opacity = '0.12';
    textNode.style.transform = 'scale(0.82)';
    textNode.style.filter = 'drop-shadow(0 0 10px rgba(56, 189, 248, 0.12))';
    requestAnimationFrame(() => {
        textNode.textContent = value;
        textNode.style.opacity = '1';
        textNode.style.transform = `scale(${scale})`;
        textNode.style.filter = 'drop-shadow(0 0 22px rgba(56, 189, 248, 0.26))';
    });
}

function setGamePresentationState(state = 'hidden') {
    const canvasContainer = document.getElementById('canvas-container');
    const uiContainer = document.getElementById('ui-container');

    if (!canvasContainer || !uiContainer) return;

    if (state === 'hidden') {
        canvasContainer.style.opacity = '0.14';
        canvasContainer.style.filter = 'blur(8px) saturate(0.7)';
        canvasContainer.style.transform = 'scale(1.012)';
        uiContainer.style.opacity = '0';
        uiContainer.style.transform = 'translateY(10px)';
        uiContainer.style.filter = 'blur(6px)';
        return;
    }

    if (state === 'countdown') {
        canvasContainer.style.opacity = '0.38';
        canvasContainer.style.filter = 'blur(2px) saturate(0.88)';
        canvasContainer.style.transform = 'scale(1.01)';
        uiContainer.style.opacity = '0.2';
        uiContainer.style.transform = 'translateY(4px)';
        uiContainer.style.filter = 'blur(2px)';
        return;
    }

    canvasContainer.style.opacity = '1';
    canvasContainer.style.filter = 'none';
    canvasContainer.style.transform = 'scale(1)';
    uiContainer.style.opacity = '1';
    uiContainer.style.transform = 'translateY(0)';
    uiContainer.style.filter = 'none';
}

function attachRendererToCanvasHost() {
    const canvasHost = document.getElementById('canvas-container');
    if (!canvasHost || !renderer?.domElement) return false;

    if (renderer.domElement.parentElement !== canvasHost) {
        if (renderer.domElement.parentElement) {
            renderer.domElement.parentElement.removeChild(renderer.domElement);
        }
        if (canvasHost.firstElementChild && canvasHost.firstElementChild !== renderer.domElement) {
            canvasHost.innerHTML = '';
        }
        canvasHost.appendChild(renderer.domElement);
    }

    onWindowResize();

    return Boolean(
        canvasHost.contains(renderer.domElement) &&
        renderer.domElement.width > 0 &&
        renderer.domElement.height > 0
    );
}

function initGameSession() {
    console.log("Starting Game Session...");
    const sessionId = ++activeGameSessionId;
    CONFIG.score = 0;
    CONFIG.streak = 0;
    CONFIG.wrongAnswers = [];
    CONFIG.totalDistance = 0;
    CONFIG.accumulatedPlayTime = 0;
    CONFIG.gameEndTime = 0;
    CONFIG.isPaused = false;
    // A real session is now live in memory; its results have not been committed
    // to history / voyage yet. These flags drive the refresh-safe results path.
    // Experiment sessions keep their own records (pages/lab) and must never be
    // committed into the training / challenge history.
    liveSessionInMemory = !isLabMode();
    sessionResultsCommitted = false;
    settingsPauseActive = false;
    lastNewRecords = { isNewDist: false, isNewAcc: false, isNewTime: false };
    // Remember which mode is being played so the results page can pick the right
    // layout even after a refresh clears in-memory app state.
    if (!isLabMode()) {
        try {
            localStorage.setItem('last_session_mode', CONFIG.testMode);
            localStorage.setItem('last_session_difficulty', CONFIG.difficulty || '');
        } catch (e) { /* best-effort */ }
    }
    currentQuestionIndex = 0;
    questionBank = [];
    isWaitingForQuestions = false;
    isFetchingQuestion = false;
    lastFetchTime = 0;
    fallbackQuestionCursor = loadFallbackQuestionCursor();
    trainingAnalytics = createTrainingAnalytics();
    resetStudySession();
    if (isStudyMode()) {
        initStudySession();
    } else if (isLabMode()) {
        // Experiment: no voyage totals, no coaching cues over the test.
    } else {
        // Cumulative voyage totals (cloud when signed in, local otherwise).
        loadVoyageTotals().catch(() => {});
        // Teach the core mapping as play begins (after the entry countdown).
        setTimeout(showOnboardingCue, 3500);
        setTimeout(showVoyageContinuationCue, 13000);
    }
    // Personalize thresholds from recent history (resolves within the first
    // moments of play; defaults apply until then and for new players).
    resolveAdaptiveFocusTraining().catch(() => {});
    hideBreathingPrompt();
    hideBreathingIntervention();
    updateLoadingStatus(
        isStudyMode()
            ? langText('準備緊閱讀畫面…', 'Getting the reading screen ready…')
            : isTrainingMode()
                ? langText('準備緊訓練場景…', 'Getting the training scene ready…')
                : I18N[CONFIG.currentLang].preparing_game
    );

    // Re-attach the existing WebGL canvas when the SPA remounts the game page.
    if (scene && renderer?.domElement) {
        attachRendererToCanvasHost();
    }
    
    // Reset 3D Positions for new game
    if (boat) boat.position.set(0, 0, 0);
    if (water) water.position.z = 0;
    if (camera) camera.position.set(0, 20, 44);
    if (controls) controls.target.set(0, 0, 0);
    
    updateStreakDisplay();
    
    if (selectedInputMode === 'simulation' && typeof enterSimulationMode === 'function') {
        enterSimulationMode();
    } else if (selectedInputMode === 'eeg') {
        isSimulationMode = false;
        eegModeActive = true;
        updateSimulationHint();
        setEEGConnectionState(
            isConnected ? 'connected' : 'warning',
            isConnected
                ? langText('連接程式接通咗，等緊頭帶嘅數據。', 'The link program is connected. Waiting for data from the headband.')
                : langText('已經揀咗腦電波頭帶，等緊連接程式同訊號。', 'Brainwave headband chosen. Waiting for the link program and a signal.')
        );
    } else {
        isSimulationMode = false;
        updateSimulationHint();
        updateModeStatusUI();
    }
    
    // Reset Score UI
    applySessionModeUI();
    document.getElementById('distance-value').textContent = "0.0 m";
    document.getElementById('play-time-value').textContent = "00:00";
    
    if (startupTimeoutId) {
        clearTimeout(startupTimeoutId);
        startupTimeoutId = null;
    }

    // Startup watchdog (2026-07-11): the variable existed but nothing ever
    // ARMED it, so a stalled asset/API request or a silent boot exception left
    // the loader up forever — the "cannot enter the game" hang. If the
    // countdown hasn't begun within 25s, recover to setup with a clear message.
    startupTimeoutId = setTimeout(() => {
        startupTimeoutId = null;
        if (sessionId !== activeGameSessionId) return;
        handleStartupFailure(langText(
            '載入用咗太耐，可能係網絡或者部機比較慢。已經帶你返去設定頁，請再試一次。',
            'Loading took too long, perhaps a slow network or device. You are back at setup. Please try again.'
        ));
    }, 25000);

    // Initial Hint Check
    updateSimulationHint();

    // Init 3D Scene if not already done
    if (!scene) {
        let isClassicName = false;
        try {
            init3DScene();
        } catch (e) {
            console.error("Critical: init3DScene failed", e);
            alert(langText('場景開唔到：', 'The scene could not start: ') + e.message);
            // We might still want to proceed or stop?
            // If scene is broken, game won't work.
            // But let's let it fall through to the Promise logic which might try to start anyway.
        }
        // Use Precision Loop
        if (typeof gameLoop !== 'undefined') {
            gameLoop.start();
        } else {
            animate();
        }
    } else {
        // If scene exists, just ensure game loop is running
        if (typeof gameLoop !== 'undefined' && !gameLoop.isRunning) {
            gameLoop.start();
        }
    }
    
    setGamePresentationState('hidden');

    showTransitionLoader(
        isStudyMode()
            ? langText('準備緊海景同閱讀畫面…', 'Getting the sea and the reading screen ready…')
            : isTrainingMode()
                ? langText('準備緊場景…', 'Getting the scene ready…')
                : langText('準備緊場景同題目…', 'Getting the scene and the questions ready…')
    );

    // Initial Load: keep question panel hidden until countdown finishes
    const qPanel = document.getElementById('question-panel');
    qPanel.style.display = 'none';
    const qHeader = document.getElementById('question-header');
    qHeader.textContent = I18N[CONFIG.currentLang].game_question_title;
    document.getElementById('question-text').textContent = "";
    document.getElementById('question-options').innerHTML = "";
    
    // Challenge-mode question seeding (2026-07-11):
    // - Real EEG sessions keep the short AI-first window (abortable fetch).
    // - Simulation/camera sessions are the demo path and must NEVER wait on
    //   the network: seed instantly from the bilingual local bank, then let
    //   an AI top-up merge in quietly in the background.
    // Training mode has no questions at all.
    let initialQuestionPromise = Promise.resolve();
    if (shouldUseQuestionFlow()) {
        if (selectedInputMode === 'eeg') {
            initialQuestionPromise = fetchBatchQuestions(INITIAL_PLAYABLE_QUESTIONS, true);
        } else {
            if (questionBank.length === 0) {
                questionBank = getFallbackQuestions(INITIAL_PLAYABLE_QUESTIONS);
                currentQuestionIndex = 0;
            }
            setTimeout(() => {
                if (sessionId !== activeGameSessionId) return;
                const needed = TOTAL_QUESTIONS - questionBank.length;
                if (needed > 0) fetchBatchQuestions(needed, false).catch(() => {});
            }, 4000);
        }
    }

    const coreAssetPromise = typeof assetsLoadedPromise !== 'undefined'
        ? assetsLoadedPromise
        : (typeof boatLoadedPromise !== 'undefined' ? boatLoadedPromise : Promise.resolve());

    Promise.allSettled([coreAssetPromise, initialQuestionPromise]).then(() => {
        if (sessionId !== activeGameSessionId) return;
        // 1. Ensure boat exists if it failed
        if (!boat) {
            console.warn("Boat missing after timeout. Creating fallback.");
            boat = createFallbackBoat();
            boat.position.y = -0.35;
            scene.add(boat);
        }

        // Lay the route out ahead + snap the hull onto it, facing along it.
        resetVoyage(boat.position.z);
        boat.position.x = routeXAt(boat.position.z);
        boatYaw = routeYawAt(boat.position.z);
        boat.rotation.y = -boatYaw;

        // Study Mode reads on an open sea: same sky/water/weather, but no
        // hull, no route dashes, no buoys. Everything stays in the scene
        // (hidden) so a training/challenge run afterwards gets them back.
        boat.visible = !isStudyReading();
        setVoyageVisible(!isStudyReading());

        attachRendererToCanvasHost();
        const canvasHost = document.getElementById('canvas-container');
        const hasRenderableScene = Boolean(
            scene &&
            camera &&
            renderer &&
            renderer.domElement &&
            canvasHost &&
            canvasHost.contains(renderer.domElement) &&
            renderer.domElement.width > 0 &&
            renderer.domElement.height > 0
        );

        if (!hasRenderableScene) {
            handleStartupFailure(langText('場景開唔到。請重新揀一次量度方法。', 'The scene could not start. Please choose how to measure again.'));
            return;
        }
        
        // 2. Ensure questions exist for the first playable frame after AI had a chance to respond
        if (shouldUseQuestionFlow() && questionBank.length === 0) {
            console.warn("Questions not ready yet. Using local starter questions.");
            questionBank = getFallbackQuestions(INITIAL_PLAYABLE_QUESTIONS);
            currentQuestionIndex = 0;
        }

        // 3. Force Camera & Controls to Game Position (Prevent Fly-in glitch)
        // MOVED BEFORE WARM-UP to ensure warm-up frame is correct
        if (boat && camera && controls) {
             let screenOffsetX = 0;
             if (window.innerWidth < 1024) screenOffsetX = -4;
             if (window.innerWidth < 720) screenOffsetX = -8;

             const targetOffset = new THREE.Vector3(20 + screenOffsetX, 11, 36); 
             const targetPos = boat.position.clone().add(targetOffset);
             camera.position.copy(targetPos);
             
             const lookAtTarget = new THREE.Vector3(
                boat.position.x + 0.6 + screenOffsetX,
                boat.position.y + 2.8,
                boat.position.z - 1.2
            );
            controls.target.copy(lookAtTarget);
            controls.update();
        }

        // 4. PRE-COMPILE SHADERS & GPU WARM-UP
        if (renderer && scene && camera) {
            try {
                console.log("Pre-compiling shaders...");
                renderer.compile(scene, camera);
                
                // GPU WARM-UP: Render a transparent frame to force texture upload
                const originalClearAlpha = renderer.getClearAlpha();
                renderer.setClearAlpha(0); // Transparent background
                renderer.render(scene, camera);
                renderer.setClearAlpha(originalClearAlpha); // Restore
                console.log("GPU Warm-up complete.");
            } catch (e) {
                console.warn("GPU Warm-up error (non-fatal):", e);
            }
        }

        // 5. Keep loader visible until countdown starts, then reveal scene
        const iLoader = document.getElementById('initial-loader');
        if (iLoader) {
             iLoader.style.opacity = '0';
             setTimeout(() => { iLoader.style.display = 'none'; }, 500);
        }

        // 6. Give GPU one more frame to settle before removing the loader
        requestAnimationFrame(() => {
            requestAnimationFrame(async () => {
                hideTransitionLoader();
                // Boot has succeeded: disarm the startup watchdog NOW. Leaving
                // it to the countdown-completion callback (~4s later) creates a
                // race where a slow ~25s boot gets yanked back to setup
                // mid-countdown by its own watchdog.
                if (startupTimeoutId) {
                    clearTimeout(startupTimeoutId);
                    startupTimeoutId = null;
                }
                setGamePresentationState('countdown');

                // Real EEG: hold the countdown until the headset is actually
                // producing a usable reading, then start on its own. Starting
                // regardless meant the session opened with the clock already
                // paused and the boat still, which reads as "this mode is
                // broken" rather than "fix your sensor".
                await waitForUsableEEG();

                startCountdown(() => {
                    if (sessionId !== activeGameSessionId) return;
                    setGamePresentationState('active');
                    // Experiment: no background music, so both test conditions
                    // are heard the same way.
                    if (!isLabMode()) startBGM();
                    CONFIG.gameStartTime = performance.now();
                    isGameActive = true; 
                    if (isLabMode() && typeof runtimeActiveHandler === 'function') {
                        runtimeActiveHandler();
                    }
                    if (shouldUseQuestionFlow()) {
                        loadQuestionFromBank();
                    }
                    if (startupTimeoutId) {
                        clearTimeout(startupTimeoutId);
                        startupTimeoutId = null;
                    }
                    
                    // After game starts, keep filling the bank in background if needed.
                    if (shouldUseQuestionFlow() && questionBank.length < TOTAL_QUESTIONS) {
                        fetchBatchQuestions(TOTAL_QUESTIONS - questionBank.length, false);
                    }
                });
            });
        });
    }).catch(err => {
        if (sessionId !== activeGameSessionId) return;
        console.error("Critical Error during game start:", err);
        handleStartupFailure(err?.message || langText('載入唔到。請重新揀一次模式。', 'Loading failed. Please choose the mode again.'));
        
        // Ensure loaders are hidden on error too
        const tLoader = document.getElementById('transition-loader');
        if (tLoader) {
            tLoader.innerHTML = `
                <div style="color: #ff4444; padding: 20px; text-align: center;">
                    <h2>${I18N[CONFIG.currentLang].loading_failed}</h2>
                    <p>${err.message}</p>
                    <button onclick="location.reload()" style="margin-top: 20px; padding: 10px 20px; cursor: pointer;">${I18N[CONFIG.currentLang].retry}</button>
                </div>
            `;
        }
        
        const iLoader = document.getElementById('initial-loader');
        if (iLoader) iLoader.style.display = 'none'; // Hide initial loader so transition loader (with error) is visible? 
        // Or show error on initial loader?
        
        if (iLoader && iLoader.style.display !== 'none') {
             iLoader.innerHTML = `
                <div style="color: #ff4444; padding: 20px; text-align: center;">
                    <h2>${I18N[CONFIG.currentLang].loading_failed}</h2>
                    <p>${err.message}</p>
                    <button onclick="location.reload()" style="margin-top: 20px; padding: 10px 20px; cursor: pointer;">${I18N[CONFIG.currentLang].retry}</button>
                </div>
            `;
        }

    });
}

// --- Language System ---
function setupLanguageListeners() {
    const langHkButton = document.getElementById('lang-hk');
    const langEnButton = document.getElementById('lang-en');
    if (langHkButton) langHkButton.addEventListener('click', () => switchLanguage('hk'));
    if (langEnButton) langEnButton.addEventListener('click', () => switchLanguage('en'));
}

function switchLanguage(lang) {
    CONFIG.currentLang = lang;
    localStorage.setItem('game_lang', lang);
    document.body.dataset.lang = lang;
    document.documentElement.lang = lang === 'hk' ? 'zh-HK' : 'en';

    // Update Buttons
    const langHkButton = document.getElementById('lang-hk');
    const langEnButton = document.getElementById('lang-en');
    if (langHkButton) langHkButton.classList.toggle('active', lang === 'hk');
    if (langEnButton) langEnButton.classList.toggle('active', lang === 'en');

    // Update Text Content
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (I18N[lang][key]) {
            el.textContent = I18N[lang][key];
        }
    });
}

// --- Game Logic & AI ---
function setupGameListeners() {
    // Slider removed as requested.
    // Default state: No EEG connected -> Focus disabled, Speed 55km/h
    focusLevel = 0; 
    updateSpeedVisuals();
    
    // Disable Focus Display initially
    document.getElementById('focus-value').textContent = "--";
    document.getElementById('focus-bar').style.width = '0%';
    
    // Setup EEG Connect Button
    const btnConnect = document.getElementById('btn-connect-eeg');
    if(btnConnect) {
        btnConnect.addEventListener('click', connectBLE);
    }
}

let focusInterval;

function renderFocusTelemetry(level = 0) {
    const safeLevel = THREE.MathUtils.clamp(Math.round(level), 0, 100);
    const focusValEl = document.getElementById('focus-value');
    if (focusValEl) {
        focusValEl.textContent = `${safeLevel}%`;
        focusValEl.dataset.boost = String(safeLevel >= 100);
    }

    // Focus-zone band: read the STATE, not just the number.
    const zoneChip = document.getElementById('focus-zone-chip');
    if (zoneChip) {
        zoneChip.style.display = '';
        let zoneClass = 'zone-stable';
        let zoneText = langText('穩定', 'Steady');
        if (safeLevel < FOCUS_TRAINING.lowThreshold) {
            zoneClass = 'zone-low';
            zoneText = langText('分心', 'Drifting');
        } else if (safeLevel > 80) {
            zoneClass = 'zone-flow';
            zoneText = langText('好專注', 'In the zone');
        }
        if (zoneChip.className !== zoneClass) zoneChip.className = zoneClass;
        if (zoneChip.textContent !== zoneText) zoneChip.textContent = zoneText;
    }
    const focusIndicatorEl = document.getElementById('focus-indicator');
    if (focusIndicatorEl) {
        focusIndicatorEl.dataset.boost = String(safeLevel >= 100);
    }

    const focusBarEl = document.getElementById('focus-bar');
    if (focusBarEl) applyTelemetryBarState('focus', safeLevel);
}

function renderSpeedTelemetry(speedKmh = 0) {
    const safeSpeed = Math.max(0, Number(speedKmh) || 0);
    const speedValEl = document.getElementById('speed-value');
    const hasBoostTone = getEffectiveFocusLevel() >= 100;
    if (speedValEl) {
        updateDigitDisplay(speedValEl, `${Math.round(safeSpeed)} km/h`);
        speedValEl.dataset.boost = String(hasBoostTone);
    }

    const speedBarEl = document.getElementById('speed-bar');
    if (speedBarEl) {
        const maxSpeed = CONFIG.MAX_SHIP_SPEED;
        const speedPercent = THREE.MathUtils.clamp((safeSpeed / maxSpeed) * 100, 0, 100);
        applyTelemetryBarState('speed', speedPercent);
    }
}

function applyTelemetryBarState(kind, percent = 0) {
    const barEl = document.getElementById(kind === 'focus' ? 'focus-bar' : 'speed-bar');
    if (!barEl) return;

    const clamped = THREE.MathUtils.clamp(percent, 0, 100);
    const state = HUD_GRADIENTS[kind].find((item) => clamped <= item.max) || HUD_GRADIENTS[kind][HUD_GRADIENTS[kind].length - 1];
    barEl.style.width = `${clamped}%`;
    
    // Create layers for smooth crossfade if they don't exist
    let bgLayer = barEl.querySelector('.bg-layer');
    let nextBgLayer = barEl.querySelector('.next-bg-layer');
    
    if (!bgLayer) {
        barEl.style.position = 'relative';
        barEl.style.background = state.gradient;
        barEl.style.backgroundImage = state.gradient;
        barEl.style.overflow = 'hidden';
        barEl.style.isolation = 'isolate';
        barEl.style.zIndex = '0';
        
        bgLayer = document.createElement('div');
        bgLayer.className = 'bg-layer';
        bgLayer.style.position = 'absolute';
        bgLayer.style.inset = '0';
        bgLayer.style.borderRadius = 'inherit';
        bgLayer.style.zIndex = '0';
        bgLayer.style.background = state.gradient;
        bgLayer.style.pointerEvents = 'none';
        barEl.appendChild(bgLayer);
        
        nextBgLayer = document.createElement('div');
        nextBgLayer.className = 'next-bg-layer';
        nextBgLayer.style.position = 'absolute';
        nextBgLayer.style.inset = '0';
        nextBgLayer.style.borderRadius = 'inherit';
        nextBgLayer.style.zIndex = '1';
        nextBgLayer.style.opacity = '0';
        nextBgLayer.style.transition = 'opacity 0.6s ease';
        nextBgLayer.style.pointerEvents = 'none';
        barEl.appendChild(nextBgLayer);
        
        barEl.dataset.currentGradient = state.gradient;
    }

    barEl.style.background = state.gradient;
    barEl.style.backgroundImage = state.gradient;
    if (bgLayer) bgLayer.style.zIndex = '0';
    if (nextBgLayer) nextBgLayer.style.zIndex = '1';

    if (barEl.dataset.currentGradient !== state.gradient) {
        // Crossfade to new gradient
        nextBgLayer.style.background = state.gradient;
        // Force reflow
        void nextBgLayer.offsetWidth;
        nextBgLayer.style.opacity = '1';
        
        // After transition, swap and reset
        setTimeout(() => {
            bgLayer.style.background = state.gradient;
            nextBgLayer.style.opacity = '0';
            barEl.dataset.currentGradient = state.gradient;
        }, 600);
    }
    
    barEl.style.boxShadow = state.glow;
    barEl.dataset.tone = state.tone;
}

function resetFocusTelemetry(usePlaceholder = false) {
        focusLevel = 0;
        targetSpeed = 0;
        boatSpeed = 0;
        isHeadsetConnected = false;
        hasLiveEEGData = false;
        smoothedAttention = null;
        lastValidEEGDataTime = 0;
        trainingAnalytics.promptActive = false;
        trainingAnalytics.interventionActive = false;
        trainingAnalytics.boostActive = false;
        trainingAnalytics.boostEndsAt = 0;
        hideBreathingPrompt();
        hideBreathingIntervention();

        const focusValEl = document.getElementById('focus-value');
        if (focusValEl) {
            focusValEl.textContent = usePlaceholder ? '--' : '0%';
            focusValEl.dataset.boost = 'false';
        }
        const focusIndicatorEl = document.getElementById('focus-indicator');
        if (focusIndicatorEl) focusIndicatorEl.dataset.boost = 'false';
        const speedValEl = document.getElementById('speed-value');
        if (speedValEl) speedValEl.dataset.boost = 'false';

        const focusBarEl = document.getElementById('focus-bar');
        if (focusBarEl) applyTelemetryBarState('focus', 0);

        renderSpeedTelemetry(0);
    }

function startFocusSimulation() {
        if(focusInterval) clearInterval(focusInterval);
        
        // Only run if in simulation mode
        if (!isSimulationMode) return;
        
        console.log("Starting Focus Simulation...");
        resetFocusTelemetry(false);
        const useFallbackProfile = CONFIG.focusSource !== 'camera-ready';
        focusLevel = useFallbackProfile ? 62 : 58;
        let phase = 0;
        let segmentTicks = 0;
        let profile = {
            baseline: 60,
            amplitude: 6,
            jitter: 3,
            detail: langText('校準緊，訊號慢慢穩定落嚟。', 'Calibrating. The signal is settling.')
        };

        const createFallbackProfile = () => {
            const isHighFocus = Math.random() < SIMULATION_STABLE_SEGMENT_PROBABILITY;
            if (isHighFocus) {
                return {
                    baseline: THREE.MathUtils.randFloat(64, 86),
                    amplitude: THREE.MathUtils.randFloat(4.2, 7.2),
                    jitter: THREE.MathUtils.randFloat(1.4, 3.0),
                    duration: Math.round(THREE.MathUtils.randFloat(5, 11)),
                    detail: langText('示範模式：用緊內置曲線（穩定嘅一段）。', 'Demo mode: built-in curve, a steady stretch.')
                };
            }

            return {
                baseline: THREE.MathUtils.randFloat(34, 52),
                amplitude: THREE.MathUtils.randFloat(4.5, 8.0),
                jitter: THREE.MathUtils.randFloat(2.4, 4.2),
                duration: Math.round(THREE.MathUtils.randFloat(2, 4)),
                detail: langText('示範模式：用緊內置曲線（短暫分心嘅一段）。', 'Demo mode: built-in curve, a short drifting stretch.')
            };
        };

        const nextProfile = () => {
            if (useFallbackProfile) {
                profile = createFallbackProfile();
                segmentTicks = profile.duration;
                setEEGConnectionState('simulation', profile.detail);
            } else {
                setEEGConnectionState('simulation', langText('相機準備好，而家用鏡頭睇你嘅專注。', 'Camera ready. Watching your focus through the lens.'));
            }
        };

        nextProfile();

        focusInterval = setInterval(() => {
            if (useFallbackProfile) {
                if (segmentTicks <= 0) nextProfile();
                segmentTicks -= 1;
                phase += 0.38;
                const wave = Math.sin(phase) * profile.amplitude;
                const drift = Math.sin(phase * 0.42) * 3.5;
                const jitter = (Math.random() - 0.5) * profile.jitter * 2;
                focusLevel = THREE.MathUtils.clamp(profile.baseline + wave + drift + jitter, 0, 100);
            } else {
                const cameraTracking = getCameraTrackingStatus();
                if (!cameraTracking.streamActive || !cameraTracking.modelReady || !cameraTracking.isPredicting) {
                    focusLevel = 0;
                    setEEGConnectionState('warning', langText('相機未持續運作，計時會保持暫停。', 'The camera is not running steadily, so the timer stays paused.'));
                } else if (!cameraTracking.hasFace && !cameraTracking.faceRecentlySeen) {
                    focusLevel = 0;
                    setEEGConnectionState('warning', langText('相機見唔到你塊面，計時暫停。請返入鏡頭範圍。', 'The camera cannot see your face, so the timer is paused. Please move back into view.'));
                } else if (!cameraTracking.hasFace && cameraTracking.faceRecentlySeen) {
                    focusLevel = Math.max(24, cameraTracking.focusScore || focusLevel || 0);
                    setEEGConnectionState('simulation', langText('鏡頭重新搵緊你塊面，專注分數暫時保持住。', 'The camera is finding your face again. Your focus score is held for a moment.'));
                } else {
                    const cameraScore = getCameraFocusScore();
                    const centeredBonus = (cameraTracking.faceCenteredness || 0) * 8;
                    const presenceBonus = (cameraTracking.facePresenceConfidence || 0) * 4;
                    focusLevel = THREE.MathUtils.clamp(cameraScore + centeredBonus + presenceBonus, 0, 100);
                    setEEGConnectionState('simulation', langText('相機睇緊你嘅專注狀態。', 'The camera is watching your focus.'));
                }
            }
            updateFocusFromEEG(Math.round(focusLevel));
        }, 1000); // Update every second like real EEG
    }

// Target speed for smooth transition
let targetSpeed = 0; 
let speedUpdateInterval;

function updateSpeedVisuals(delta = 0.016) {
    // Focus 0-100 maps to speed 0-MAX, but through a hull with mass: the raw
    // signal steps once a second, so it is eased first, then the speed chases
    // it under an acceleration limit (throttle slower than drag).
    if (CONFIG.isPaused) {
        targetSpeed = 0;
        boatSpeed = 0;
        renderSpeedTelemetry(0);
        return;
    }

    smoothedHelmFocus = THREE.MathUtils.damp(smoothedHelmFocus, getEffectiveFocusLevel(), 0.9, delta);

    const canDriveWithEEG = selectedInputMode === 'eeg' && isHeadsetConnected && hasLiveEEGData;
    if (canDriveWithEEG || isSimulationMode) {
        const maxSpeed = CONFIG.MAX_SHIP_SPEED;
        const normalizedFocus = THREE.MathUtils.clamp(smoothedHelmFocus / 100, 0, 1);
        targetSpeed = Math.pow(normalizedFocus, 1.18) * maxSpeed;
    } else {
        // Not connected: drift to a stop.
        targetSpeed = 0;
    }

    const rate = targetSpeed > boatSpeed ? 22 : 30; // km/h per second
    boatSpeed += THREE.MathUtils.clamp(targetSpeed - boatSpeed, -rate * delta, rate * delta);

    // Update UI Text/Bar
    renderSpeedTelemetry(boatSpeed);
}

function loadQuestionFromBank() {
    if (!shouldUseQuestionFlow()) {
        showResults();
        return;
    }
    if (currentQuestionIndex < questionBank.length) {
        isWaitingForQuestions = false;
        renderPuzzle(questionBank[currentQuestionIndex]);
    } else if (questionBank.length < TOTAL_QUESTIONS) {
        // Waiting for background fetch
        isWaitingForQuestions = true;
        const qPanel = document.getElementById('question-panel');
        const qHeader = document.getElementById('question-header');
        const qText = document.getElementById('question-text');
        const qOptions = document.getElementById('question-options');
        
        qPanel.style.display = 'block';
        qHeader.textContent = I18N[CONFIG.currentLang].game_question_title;
        qText.textContent = langText('加緊多啲題目…', 'Loading more questions…');
        qOptions.innerHTML = '<div style="text-align:center; padding: 20px;">⏳</div>'; 

        const needed = TOTAL_QUESTIONS - questionBank.length;
        if (needed > 0) {
            fetchBatchQuestions(needed, false);
        }
    } else {
        // Game Over - Show Results
        showResults();
    }
}

// Derive the display metrics from whatever session state is currently in
// memory. Works identically for a live finish and for a snapshot rehydrated
// after refresh, because both leave the same CONFIG / trainingAnalytics fields
// populated. gameEndTime and gameStartTime are performance.now() readings from
// the ORIGINAL page load; only their difference (a duration) is used, so it
// survives a refresh that resets the performance clock.
function computeResultDisplayValues() {
    const accuracy = (CONFIG.score / TOTAL_QUESTIONS) * 100;
    const focusedRatio = CONFIG.accumulatedPlayTime > 0
        ? (trainingAnalytics.focusedTimeMs / CONFIG.accumulatedPlayTime) * 100
        : 0;
    const averageRecoveryMs = trainingAnalytics.recoveryDurationsMs.length > 0
        ? trainingAnalytics.recoveryDurationsMs.reduce((sum, value) => sum + value, 0) / trainingAnalytics.recoveryDurationsMs.length
        : 0;
    const totalTimeMs = Math.max(0, CONFIG.gameEndTime - CONFIG.gameStartTime);
    return { accuracy, focusedRatio, averageRecoveryMs, totalTimeMs };
}

// Persist the finished session so a refresh can restore it instead of showing
// zeros. Best-effort: never throws into the render path.
function saveLastSessionSnapshot() {
    try {
        const snapshot = {
            v: 1,
            savedAt: Date.now(),
            // Context (lets the results page pick the right mode layout on refresh).
            testMode: CONFIG.testMode,
            difficulty: CONFIG.difficulty,
            focusSource: CONFIG.focusSource,
            // Raw session state the renderers read.
            score: CONFIG.score,
            totalDistance: CONFIG.totalDistance,
            accumulatedPlayTime: CONFIG.accumulatedPlayTime || 0,
            gameStartTime: CONFIG.gameStartTime,
            gameEndTime: CONFIG.gameEndTime,
            wrongAnswers: CONFIG.wrongAnswers || [],
            analytics: {
                focusedTimeMs: trainingAnalytics.focusedTimeMs,
                recoveryDurationsMs: trainingAnalytics.recoveryDurationsMs,
                interventionCount: trainingAnalytics.interventionCount,
                flowStars: trainingAnalytics.flowStars,
                checkpointCount: trainingAnalytics.checkpointCount,
                goldenTimeMs: trainingAnalytics.goldenTimeMs,
                focusSamples: trainingAnalytics.focusSamples
            },
            stableThreshold: FOCUS_TRAINING.stableThreshold,
            recoveryThreshold: FOCUS_TRAINING.recoveryThreshold,
            summary: lastSessionSummary,
            voyageTotals: voyageTotals,
            study: lastStudyReport
        };
        localStorage.setItem(LAST_SESSION_SNAPSHOT_KEY, JSON.stringify(snapshot));
    } catch (e) {
        /* storage full/blocked: refresh restore is best-effort */
    }
}

// Rehydrate in-memory session state from the last snapshot (refresh path).
// Returns true if a snapshot was found and applied. Deliberately does NOT touch
// liveSessionInMemory, so it can never be mistaken for a live finish and will
// never re-commit history / voyage totals.
function applySnapshotToMemory() {
    let snapshot = null;
    try {
        const raw = localStorage.getItem(LAST_SESSION_SNAPSHOT_KEY);
        snapshot = raw ? JSON.parse(raw) : null;
    } catch (e) {
        snapshot = null;
    }
    if (!snapshot) return false;

    CONFIG.testMode = ['training', 'challenge', 'study'].includes(snapshot.testMode) ? snapshot.testMode : CONFIG.testMode;
    CONFIG.difficulty = snapshot.difficulty ?? CONFIG.difficulty;
    CONFIG.focusSource = snapshot.focusSource || CONFIG.focusSource;
    CONFIG.studySubject = snapshot.study?.subject || CONFIG.studySubject;
    CONFIG.studyDepth = snapshot.study?.depth || CONFIG.studyDepth;
    lastStudyReport = snapshot.study || null;
    CONFIG.score = Number(snapshot.score) || 0;
    CONFIG.totalDistance = Number(snapshot.totalDistance) || 0;
    CONFIG.accumulatedPlayTime = Number(snapshot.accumulatedPlayTime) || 0;
    CONFIG.gameStartTime = Number(snapshot.gameStartTime) || 0;
    CONFIG.gameEndTime = Number(snapshot.gameEndTime) || 0;
    CONFIG.wrongAnswers = Array.isArray(snapshot.wrongAnswers) ? snapshot.wrongAnswers : [];

    const a = snapshot.analytics || {};
    trainingAnalytics.focusedTimeMs = Number(a.focusedTimeMs) || 0;
    trainingAnalytics.recoveryDurationsMs = Array.isArray(a.recoveryDurationsMs) ? a.recoveryDurationsMs : [];
    trainingAnalytics.interventionCount = Number(a.interventionCount) || 0;
    trainingAnalytics.flowStars = Number(a.flowStars) || 0;
    trainingAnalytics.checkpointCount = Number(a.checkpointCount) || 0;
    trainingAnalytics.goldenTimeMs = Number(a.goldenTimeMs) || 0;
    trainingAnalytics.focusSamples = Array.isArray(a.focusSamples) ? a.focusSamples : [];

    if (Number.isFinite(snapshot.stableThreshold)) FOCUS_TRAINING.stableThreshold = snapshot.stableThreshold;
    if (Number.isFinite(snapshot.recoveryThreshold)) FOCUS_TRAINING.recoveryThreshold = snapshot.recoveryThreshold;
    lastSessionSummary = snapshot.summary || null;
    if (snapshot.voyageTotals) voyageTotals = snapshot.voyageTotals;
    lastNewRecords = { isNewDist: false, isNewAcc: false, isNewTime: false };
    return true;
}

// Last-resort restore for a browser that never ran the session (new device,
// cleared storage): rebuild the summary-level display state from the newest
// cross-session history entry. History rows carry no per-sample data, so the
// hero, metric cards and halves badge show real numbers while the focus curve
// and per-question review stay empty.
function applyHistorySummaryToMemory(entry) {
    if (!entry) return false;
    const durationMs = Math.max(0, Number(entry.durationMs) || 0);
    CONFIG.testMode = entry.testMode === 'challenge' ? 'challenge' : 'training';
    CONFIG.difficulty = entry.difficulty ?? null;
    CONFIG.score = Math.round(((Number(entry.accuracy) || 0) / 100) * TOTAL_QUESTIONS);
    CONFIG.totalDistance = Number(entry.distance) || 0;
    CONFIG.accumulatedPlayTime = durationMs;
    CONFIG.gameStartTime = 0;
    CONFIG.gameEndTime = durationMs;
    CONFIG.wrongAnswers = [];
    trainingAnalytics.focusedTimeMs = ((Number(entry.focusedRatio) || 0) / 100) * durationMs;
    trainingAnalytics.recoveryDurationsMs = (Number(entry.avgRecoveryMs) || 0) > 0 ? [Number(entry.avgRecoveryMs)] : [];
    trainingAnalytics.interventionCount = Number(entry.breathingCount) || 0;
    trainingAnalytics.flowStars = 0;
    trainingAnalytics.checkpointCount = 0;
    trainingAnalytics.goldenTimeMs = 0;
    trainingAnalytics.focusSamples = [];
    lastStudyReport = null;
    lastSessionSummary = entry;
    lastNewRecords = { isNewDist: false, isNewAcc: false, isNewTime: false };
    // The page shell picked its mode before this data existed — align it.
    document.querySelector('.results-shell')?.setAttribute('data-mode', CONFIG.testMode);
    return true;
}

// Live finish: stamp the end time, record bests, build the session summary, and
// (once only) commit it to cross-session history + the voyage log. Re-entrant:
// a re-mount within the same load (e.g. language switch) repaints without
// double-counting.
function commitLiveResults() {
    if (!CONFIG.gameEndTime || CONFIG.gameEndTime < CONFIG.gameStartTime) {
        CONFIG.gameEndTime = performance.now();
    }
    const { accuracy, focusedRatio, averageRecoveryMs, totalTimeMs } = computeResultDisplayValues();

    const scoreMetric = isTrainingMode() ? focusedRatio : accuracy;
    lastNewRecords = GAME_STATS.saveBest(CONFIG.totalDistance, scoreMetric, totalTimeMs);

    // Within-session before/after: first half vs second half of the focus timeline.
    const samples = trainingAnalytics.focusSamples;
    const mid = Math.floor(samples.length / 2);
    const avgOf = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0);
    const firstHalfFocus = avgOf(samples.slice(0, mid));
    const secondHalfFocus = avgOf(samples.slice(mid));

    lastSessionSummary = {
        testMode: isTrainingMode() ? 'training' : 'challenge',
        difficulty: CONFIG.difficulty,
        focusedRatio: Math.round(focusedRatio * 10) / 10,
        avgRecoveryMs: Math.round(averageRecoveryMs),
        accuracy: isTrainingMode() ? null : Math.round(accuracy * 10) / 10,
        distance: Math.round(CONFIG.totalDistance * 10) / 10,
        durationMs: Math.round(totalTimeMs),
        firstHalfFocus: Math.round(firstHalfFocus * 10) / 10,
        secondHalfFocus: Math.round(secondHalfFocus * 10) / 10,
        breathingCount: trainingAnalytics.interventionCount,
        adaptiveThresholdUsed: FOCUS_TRAINING.recoveryThreshold,
        // New gameplay fields (local history only for now; the Supabase insert
        // maps explicit columns, so these are ignored by the cloud until D1
        // adds them to the schema with Steven's sign-off).
        flowStars: trainingAnalytics.flowStars,
        checkpoints: trainingAnalytics.checkpointCount,
        goldenTimeMs: Math.round(trainingAnalytics.goldenTimeMs)
    };

    // Study Mode: capture the reading-vs-quiz split for the results page + CSV.
    // Only (re)build while the live session exists — on the results page
    // studySession has been disposed, so keep the report built in showResults().
    if (isStudyMode() && studySession) {
        lastStudyReport = buildStudyReport();
    }

    // Study Mode: commit a summary to the SEPARATE local study history (never
    // the shared session_history, so the training/challenge trend stays clean).
    // Once per session — guarded by the same commit flag as training below.
    if (isStudyMode() && !sessionResultsCommitted && lastStudyReport) {
        const r = lastStudyReport.reading || {};
        const q = lastStudyReport.quiz || {};
        appendStudyHistory({
            student: lastStudyReport.student || '',
            subject: lastStudyReport.subject || '',
            depth: lastStudyReport.depth || '',
            readingFocusPct: Number(r.focusPct) || 0,
            readingRecoveryMs: Number(r.avgRecoveryMs) || 0,
            readingDistractions: Number(r.distractions) || 0,
            readingInterventions: Number(r.interventions) || 0,
            quizFocusPct: Number(q.focusPct) || 0,
            quizCorrect: Number(q.correct) || 0,
            quizTotal: Number(q.total) || 0
        });
        sessionResultsCommitted = true;
    }

    // Commit to cross-session history + voyage log exactly once per session, so
    // repainting the results page (language switch, etc.) never double-counts.
    // Study sessions stay OUT of the shared history/voyage — the experiment
    // records them via CSV export, and mixing them would skew the focus trend.
    if (!sessionResultsCommitted && !isStudyMode()) {
        // Track the best single-session star count (stars are open-ended, so the
        // achievements row shows "this run" vs "personal best" rather than /5).
        try {
            const prevBestStars = parseInt(localStorage.getItem('best_session_stars') || '0', 10) || 0;
            if (trainingAnalytics.flowStars > prevBestStars) {
                localStorage.setItem('best_session_stars', String(trainingAnalytics.flowStars));
            }
        } catch (e) { /* best-effort */ }
        appendSessionSummary(lastSessionSummary).catch(() => {});
        const updatedLog = appendVoyageLog({
            distanceM: CONFIG.totalDistance,
            stars: trainingAnalytics.flowStars
        });
        if (voyageTotals) {
            voyageTotals.distanceM = Math.max(voyageTotals.distanceM + CONFIG.totalDistance, updatedLog.distanceM);
            voyageTotals.stars = updatedLog.stars;
            voyageTotals.sessions = updatedLog.sessions;
        } else {
            voyageTotals = { ...updatedLog };
        }
        sessionResultsCommitted = true;
    }

    saveLastSessionSnapshot();
}

// Escape user/AI-provided text before it goes into innerHTML (review cards show
// AI-generated questions + answer strings — never trust them as markup).
function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Bilingual label for the focus input source (hero chip).
function focusSourceLabel() {
    const src = String(CONFIG.focusSource || '');
    if (src.includes('eeg')) return langText('腦電波頭帶', 'Brainwave headband');
    if (src.includes('camera')) return langText('相機', 'Camera');
    return langText('示範模式', 'Demo mode');
}

// Bilingual difficulty label (challenge hero chip).
function difficultyLabel() {
    const d = CONFIG.difficulty;
    if (d === 'easy') return langText('容易', 'Easy');
    if (d === 'hard') return langText('困難', 'Hard');
    return langText('普通', 'Medium');
}

// MM:SS clock for hero/metrics (GAME_STATS.formatTime is finer, MM:SS.cs).
function formatClock(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// 1. Hero verdict — a 3-second read of "how did I do?".
function buildHeroHTML(values) {
    const { accuracy, focusedRatio, totalTimeMs } = values;
    const source = focusSourceLabel();
    const summary = lastSessionSummary || {};
    const withinDelta = (summary.secondHalfFocus || 0) - (summary.firstHalfFocus || 0);

    if (isTrainingMode()) {
        let headline;
        if (withinDelta >= 3) headline = langText('越練越穩 ⛵', 'Steadier as you went ⛵');
        else if (focusedRatio >= 55) headline = langText('一段穩定專注嘅航程 ⛵', 'A steady, focused voyage ⛵');
        else headline = langText('專注練緊，繼續加油 ⛵', 'Your focus is growing. Keep going ⛵');

        const deltaChip = Math.abs(withinDelta) >= 3
            ? `<span class="results-subchip ${withinDelta > 0 ? 'is-up' : 'is-down'}">${langText('今次', 'This run')} ${withinDelta >= 0 ? '+' : ''}${withinDelta.toFixed(1)} ${withinDelta > 0 ? '↑' : '↓'}</span>`
            : '';

        return `
            <div class="results-hero-chips">
                <span class="results-chip">${langText('訓練', 'Training')}</span>
                <span class="results-chip">${formatClock(totalTimeMs)}</span>
                <span class="results-chip">${source}</span>
            </div>
            <h1 class="results-hero-headline">${headline}</h1>
            <div class="results-hero-sub">
                <span class="results-subchip">${langText('專注穩定程度', 'Focus steadiness')} <span class="accent">${Math.round(focusedRatio)}%</span></span>
                ${deltaChip}
            </div>`;
    }

    // Verdict copy scales with the score band.
    let verdict;
    if (accuracy >= 100) verdict = langText('全部答啱，有壓力都好清醒', 'right. A perfect, clear-headed run');
    else if (accuracy >= 80) verdict = langText('答啱，有壓力都保持到專注', 'right. Your focus held under pressure');
    else if (accuracy >= 60) verdict = langText('答啱，穩步進步緊', 'right. Steady progress');
    else if (accuracy >= 40) verdict = langText('答啱，仲有進步空間，繼續練', 'right. There is room to grow, so keep training');
    else verdict = langText('答啱，萬事起頭難，慢慢嚟', 'right. Every start is hard, so take it step by step');

    // Study Mode uses the challenge score verdict but its own chips
    // (mode + subject·depth instead of a difficulty).
    const modeChip = isStudyMode()
        ? langText('學習', 'Study')
        : langText('挑戰', 'Challenge');
    const secondChip = isStudyMode()
        ? `${studyLabel(STUDY_SUBJECT_LABELS, CONFIG.studySubject)} · ${studyLabel(STUDY_DEPTH_LABELS, CONFIG.studyDepth)}`
        : difficultyLabel();

    return `
        <div class="results-hero-chips">
            <span class="results-chip">${modeChip}</span>
            <span class="results-chip">${escapeHtml(secondChip)}</span>
            <span class="results-chip">${source}</span>
        </div>
        <h1 class="results-hero-headline"><span class="accent">${CONFIG.score} / ${TOTAL_QUESTIONS}</span> ${verdict}</h1>
        <div class="results-hero-sub">
            <span class="results-subchip">${langText('答對率', 'Accuracy')} <span class="accent">${accuracy.toFixed(0)}%</span></span>
            <span class="results-subchip">${langText('用咗時間', 'Time taken')} <span class="accent">${formatClock(totalTimeMs)}</span></span>
        </div>`;
}

// 2. Four metric cards. Focus Stability is highlighted; the 4th card differs by
// mode (training shows session time, challenge shows distance + beacons).
function buildMetricsHTML(values) {
    const { focusedRatio, averageRecoveryMs, totalTimeMs } = values;
    const recoveryVal = averageRecoveryMs > 0
        ? `${(averageRecoveryMs / 1000).toFixed(1)}${langText(' 秒', ' s')}`
        : '—';
    const card = (icon, label, value, opts = {}) => `
        <div class="metric-card ${opts.highlight ? 'is-highlight' : ''}">
            <div class="metric-icon">${icon}</div>
            <div class="metric-label">${label}</div>
            <div class="metric-value">${value}</div>
            ${opts.badge ? `<span class="metric-badge">${opts.badge}</span>` : ''}
        </div>`;

    const focusCard = card('🎯', langText('專注穩定程度', 'Focus steadiness'), `${Math.round(focusedRatio)}%`, { highlight: true });
    const recoveryCard = card('⏱️', langText('拉返專注用咗幾耐（平均）', 'Time to refocus (average)'), recoveryVal);
    const breathingCard = card('🫁', langText('呼吸練習次數', 'Breathing exercises'), String(trainingAnalytics.interventionCount));
    const fourthCard = isTrainingMode()
        ? card('⏳', langText('訓練時間', 'Training time'), formatClock(totalTimeMs))
        : card('⚓', langText('航行距離', 'Distance sailed'), `${Math.round(CONFIG.totalDistance)} m`, {
            badge: `⚓ ${trainingAnalytics.checkpointCount} ${langText('個航標', 'beacons')}`
        });

    return focusCard + recoveryCard + breathingCard + fourthCard;
}

// 3a. Training achievements — flow stars, beacons, and the Real-EEG golden moment.
// 3b. Challenge review — a correct-count chip plus expandable wrong-answer cards.
function buildAchievementsHTML() {
    if (isTrainingMode()) {
        // Stars are open-ended (longer sessions can earn more), so a 5-slot
        // "score out of 5" would mislead. Show THIS session's count plus the
        // personal best single-session count instead.
        const stars = Math.max(0, trainingAnalytics.flowStars);
        let bestStars = 0;
        try { bestStars = parseInt(localStorage.getItem('best_session_stars') || '0', 10) || 0; } catch (e) { /* best-effort */ }
        bestStars = Math.max(bestStars, stars);
        let starIcons = '';
        const glyphs = Math.min(Math.max(stars, 1), 5);
        for (let i = 0; i < glyphs; i++) starIcons += `<span class="achv-star ${stars === 0 ? 'is-empty' : ''}">★</span>`;
        const bestChip = `<div class="achv-chip is-best">🏆 ${langText('最好嘅一次', 'Personal best')} ×${bestStars}</div>`;
        const beaconChip = `⚓ ${langText('經過', 'Passed')} ${trainingAnalytics.checkpointCount} ${langText('個航標', 'beacons')} · ${langText('行咗', 'sailed')} ${Math.round(CONFIG.totalDistance)} m`;

        const goldenSec = Math.round(trainingAnalytics.goldenTimeMs / 1000);
        const goldenCard = goldenSec > 0
            ? `<div class="achv-golden">
                   <span class="achv-golden-icon">🌅</span>
                   <span class="achv-golden-text">${langText('黃金時刻', 'Golden moment')} — ${langText('專注同放鬆同時達標，維持咗', 'focused and calm together for')} ${goldenSec}${langText(' 秒', ' s')}</span>
                   <span class="achv-golden-badge">${langText('只限腦電波頭帶', 'Headband only')}</span>
               </div>`
            : `<div class="achv-golden is-locked">
                   <span class="achv-golden-icon">🌙</span>
                   <span class="achv-golden-text">${langText('黃金時刻：專注同放鬆同時穩定 4 秒，成個海面就會變成金色黃昏。要用腦電波頭帶先做到。', 'Golden moment: stay focused and calm together for 4 seconds and the sea turns to golden dusk. It needs the brainwave headband.')}</span>
                   <span class="achv-golden-badge">${langText('只限腦電波頭帶', 'Headband only')}</span>
               </div>`;

        const voyageLine = (voyageTotals && voyageTotals.distanceM >= 1)
            ? `<p class="achv-voyage">⛵ ${langText('航海日誌', 'Voyage log')}${langText('：', ': ')}${formatVoyageTotals()}</p>`
            : '';

        return `
            <div class="results-card">
                <div class="results-card-head"><h2>${langText('成就', 'Achievements')}</h2></div>
                <div class="achv-grid">
                    <div class="achv-stars-card">
                        <div class="achv-stars">${starIcons}</div>
                        <div class="achv-stars-label">${langText('專注星', 'Focus stars')} ×${stars}${langText('（今次）', ' (this run)')}</div>
                        ${bestChip}
                        <div class="achv-chip">${beaconChip}</div>
                    </div>
                    ${goldenCard}
                    ${voyageLine}
                </div>
            </div>`;
    }

    const wrong = CONFIG.wrongAnswers || [];
    const summaryChip = `<div class="review-summary-chip">✓ ${CONFIG.score} ${langText('題答啱', 'right')}</div>`;

    let body;
    if (wrong.length === 0) {
        body = `<p class="review-empty">${langText('全部答啱，專注好穩定 ✓', 'All right, with very steady focus ✓')}</p>`;
    } else {
        const items = wrong.map((item) => `
            <div class="review-item">
                <button type="button" class="review-q-btn">
                    <span class="review-q-left">
                        <span class="review-x">✗</span>
                        <span class="review-q-text">${escapeHtml(item.question)}</span>
                    </span>
                    <span class="review-caret">▾</span>
                </button>
                <div class="review-detail">
                    <div class="review-answer is-your">
                        <div class="review-answer-label">${langText('你嘅答案', 'Your answer')}</div>
                        <div class="review-answer-text">${escapeHtml(item.userChoice)}</div>
                    </div>
                    <div class="review-answer is-correct">
                        <div class="review-answer-label">${langText('正確答案', 'Correct answer')}</div>
                        <div class="review-answer-text">${escapeHtml(item.correctChoice)}</div>
                    </div>
                    <div class="review-answer is-explain">
                        <div class="review-answer-label">${langText('解釋', 'Explanation')}</div>
                        <div class="review-answer-text">${escapeHtml(item.explanation || langText('暫時未有解釋', 'No explanation yet'))}</div>
                    </div>
                </div>
            </div>`).join('');
        body = `<p class="review-subhead">${langText('答錯', 'Missed')} (${wrong.length})</p><div class="review-list">${items}</div>`;
    }

    return `
        <div class="results-card">
            <div class="results-card-head">
                <h2>${langText('睇返答過嘅題目', 'Review your answers')}</h2>
                ${summaryChip}
            </div>
            ${body}
        </div>`;
}

// Rotate through a copy pool across visits (index persisted in localStorage)
// so the meaning line doesn't read identical every session.
function pickRotating(storageKey, poolLength) {
    let idx = 0;
    try {
        idx = ((parseInt(localStorage.getItem(storageKey) || '-1', 10) || -1) + 1) % poolLength;
        localStorage.setItem(storageKey, String(idx));
    } catch (e) {
        idx = Math.floor(Math.random() * poolLength);
    }
    return Math.max(0, Math.min(poolLength - 1, idx));
}

// 6. Next goal — picked from THIS session's weakest metric (recovery slow →
// recovery goal; stability low → stability goal; else stretch goal). The
// meaning line comes from a pool that MATCHES the chosen goal, so it always
// speaks to the problem this session actually showed, with rotating phrasing.
function buildNextGoalHTML(values) {
    const { accuracy, focusedRatio, averageRecoveryMs } = values;
    const recoverySec = averageRecoveryMs / 1000;
    let eyebrow, title;
    let goalKind; // 'recovery' | 'stability' | 'flow' | 'accuracy'

    if (isTrainingMode()) {
        eyebrow = langText('下一個目標', 'Next goal');
        const stars = trainingAnalytics.flowStars;
        if (recoverySec > 5) {
            goalKind = 'recovery';
            const target = Math.max(3, Math.floor(recoverySec) - 1);
            title = langText(`將拉返專注嘅時間減到 ${target} 秒以內`, `Get your time to refocus under ${target} seconds`);
        } else if (focusedRatio < 60) {
            goalKind = 'stability';
            const target = Math.min(90, Math.max(Math.ceil(focusedRatio / 5) * 5, Math.round(focusedRatio) + 5));
            title = langText(`將穩定程度保持喺 ${target}% 以上`, `Keep your steadiness above ${target}%`);
        } else if (stars < 5) {
            goalKind = 'flow';
            title = langText(`下次試下攞 ${stars + 1} 粒專注星`, `Try for ${stars + 1} focus stars next time`);
        } else {
            goalKind = 'flow';
            const target = Math.min(90, Math.round(focusedRatio) + 3);
            title = langText(`試下將穩定程度推上 ${target}%`, `Try to push your steadiness to ${target}%`);
        }
    } else {
        eyebrow = langText('下一個挑戰', 'Next challenge');
        if (accuracy < 100) {
            goalKind = 'accuracy';
            const target = Math.min(100, (Math.floor(accuracy / 10) + 1) * 10);
            title = langText(`將答對率推上 ${target}%`, `Push your accuracy to ${target}%`);
        } else if (recoverySec > 5) {
            goalKind = 'recovery';
            title = langText('答題嘅時候，5 秒內拉返專注', 'While answering, refocus within 5 seconds');
        } else {
            goalKind = 'flow';
            title = langText('保持全部答啱，然後試下高一級難度', 'Keep the perfect score, then try a harder level');
        }
    }

    // Meaning lines grouped by what the player actually needs to work on.
    const insightPools = {
        recovery: [
            langText('拉返專注快，溫書分咗心都追得返。', 'Refocusing fast means you can catch up after drifting while you study.'),
            langText('上堂發夢都拉得返，就少啲「頭先講咗咩」嘅慌張。', 'Snapping back in class means fewer “what did I just miss” moments.'),
            langText('分心唔緊要，快啲返嚟先係本事。', 'Drifting is normal. Coming back fast is the skill.')
        ],
        stability: [
            langText('專注穩定，功課就做得快啲，時間留返俾自己。', 'Steady focus gets homework done sooner and leaves more time for you.'),
            langText('坐得定唔係天生，係練返嚟。你而家就係練緊。', 'Sitting still is not a talent. It is trained, and this is the training.'),
            langText('穩定專注耐啲，先跟得上老師嘅節奏。', 'Holding focus longer is how you keep up with the lesson.')
        ],
        flow: [
            langText('快啲入到狀態，打機、運動、練琴都會上手快啲。', 'Getting into the zone faster helps with games, sport and music too.'),
            langText('一粒星即係完全穩定咗 25 秒。溫書最需要呢種狀態。', 'One star means 25 fully steady seconds. That is the state studying needs.'),
            langText('入到狀態唔係靠運氣，係練得出嚟。', 'Being in the zone is not luck. It can be trained.')
        ],
        accuracy: [
            langText('有壓力都保持冷靜，考試就少啲粗心錯。', 'Staying calm under pressure means fewer careless mistakes in exams.'),
            langText('答錯唔緊要，睇返解釋先係真正學到嘢。', 'Getting one wrong is fine. Reading the explanation is where you learn.'),
            langText('見到難題都唔慌，先係真本事。', 'Not panicking at a hard question is the real skill.')
        ]
    };
    const pool = insightPools[goalKind] || insightPools.stability;
    const insight = pool[pickRotating(`nextgoal_insight_${goalKind}`, pool.length)];

    return `
        <div class="nextgoal-icon">🎯</div>
        <div class="nextgoal-body">
            <div class="nextgoal-eyebrow">${eyebrow}</div>
            <div class="nextgoal-title">${title}</div>
            <div class="nextgoal-insight">
                <span class="nextgoal-insight-icon">💡</span>
                <span>${insight}</span>
            </div>
        </div>`;
}

// Paint the results DOM from whatever session state is in memory (live or
// rehydrated). Pure rendering — no persistence side effects.
function formatMs(ms) {
    const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m > 0 ? `${m}分${r}秒` : `${r}秒`;
}
function formatMsEn(ms) {
    const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m > 0 ? `${m}m ${r}s` : `${r}s`;
}
function dur(ms) { return langText(formatMs(ms), formatMsEn(ms)); }

// Study Mode results: a reading-phase card sitting above the (challenge-style)
// quiz results, so the two phases read separately (D3-5). Numbers only — no
// untrusted strings — but escapeHtml is used defensively.
function buildStudyReadingHTML(report) {
    if (!report) return '';
    const r = report.reading;
    const subjectLabel = `${studyLabel(STUDY_SUBJECT_LABELS, report.subject)} · ${studyLabel(STUDY_DEPTH_LABELS, report.depth)}`;
    const pageRows = (r.pageTimes || []).map((p) => `
        <div class="study-res-page">
            <span>${langText('第 ' + (p.index + 1) + ' 節', 'Section ' + (p.index + 1))}</span>
            <span>${dur(p.ms)}${p.auto ? langText('（自動）', ' (auto)') : ''}</span>
        </div>`).join('');
    const metric = (label, value) => `
        <div class="study-res-metric"><span class="study-res-metric-v">${value}</span><span class="study-res-metric-l">${label}</span></div>`;
    return `
        <section class="results-card study-res-card">
            <div class="results-card-head">
                <div>
                    <h2>📖 ${langText('閱讀部分', 'Reading part')}</h2>
                    <p class="results-card-sub">${escapeHtml(subjectLabel)}</p>
                </div>
            </div>
            <div class="study-res-metrics">
                ${metric(langText('閱讀總時間', 'Total reading time'), dur(r.totalReadMs))}
                ${metric(langText('閱讀時嘅專注', 'Focus while reading'), r.focusPct + '%')}
                ${metric(langText('分心後拉返嘅次數', 'Times you refocused'), r.distractions)}
                ${metric(langText('呼吸練習次數', 'Breathing exercises'), r.interventions)}
                ${metric(langText('拉返專注用咗幾耐（平均）', 'Time to refocus (average)'), r.avgRecoveryMs > 0 ? dur(r.avgRecoveryMs) : '—')}
            </div>
            <div class="study-res-pages">${pageRows}</div>
        </section>`;
}

// A compact "quiz phase" header card (score + focus while answering). The full
// answer review is still rendered by buildAchievementsHTML (challenge branch).
function buildStudyQuizHeaderHTML(report) {
    if (!report) return '';
    const q = report.quiz;
    const metric = (label, value) => `
        <div class="study-res-metric"><span class="study-res-metric-v">${value}</span><span class="study-res-metric-l">${label}</span></div>`;
    return `
        <section class="results-card study-res-card">
            <div class="results-card-head">
                <div>
                    <h2>✍️ ${langText('答題部分', 'Quiz part')}</h2>
                    <p class="results-card-sub">${langText('固定試卷', 'Fixed quiz paper')}</p>
                </div>
            </div>
            <div class="study-res-metrics">
                ${metric(langText('分數', 'Score'), `${q.correct}/${q.total}`)}
                ${metric(langText('答題時嘅專注', 'Focus while answering'), q.focusPct + '%')}
            </div>
        </section>`;
}

// One-row CSV of the whole study session for the teacher's analysis. Generated
// locally and downloaded — never sent to a server. Student id is the numbered
// username (S01/S02…), not a real name/email.
function buildStudyCsv(report) {
    if (!report) return '';
    const r = report.reading;
    const q = report.quiz;
    const cols = [
        ['student_id', report.student],
        ['subject', report.subject],
        ['depth', report.depth],
        ['reading_total_ms', r.totalReadMs],
        ['reading_focus_pct', r.focusPct],
        ['reading_distractions', r.distractions],
        ['reading_interventions', r.interventions],
        ['reading_avg_recovery_ms', r.avgRecoveryMs],
        ['quiz_score', q.correct],
        ['quiz_total', q.total],
        ['quiz_focus_pct', q.focusPct]
    ];
    (r.pageTimes || []).forEach((p, i) => cols.push([`read_section${i + 1}_ms`, p.ms]));
    (q.answers || []).forEach((a, i) => {
        cols.push([`q${i + 1}_time_ms`, a.ms]);
        cols.push([`q${i + 1}_focus`, a.focus]);
        cols.push([`q${i + 1}_correct`, a.correct ? 1 : 0]);
    });
    const header = cols.map((c) => c[0]).join(',');
    const row = cols.map((c) => c[1]).join(',');
    return `${header}\n${row}\n`;
}

function getStoredUserEmail() {
    try { return localStorage.getItem('nf_user_email') || ''; } catch (e) { return ''; }
}

// Exposed to the results page: produce a PDF by capturing the page via the
// browser's print-to-PDF. Stamps the student's username + email into a
// print-only header first, and expands any collapsed answer-review cards so
// everything (incl. the charts) shows in the export. No external library.
function exportStudyPdf() {
    const nameEl = document.getElementById('print-student-name');
    const emailEl = document.getElementById('print-student-email');
    const dateEl = document.getElementById('print-date');
    if (nameEl) nameEl.textContent = CONFIG.currentUser || '—';
    if (emailEl) emailEl.textContent = getStoredUserEmail() || '—';
    if (dateEl) dateEl.textContent = new Date().toLocaleString();
    // Expand collapsed wrong-answer review cards so they print in full.
    document.querySelectorAll('.review-item').forEach((el) => el.classList.add('is-open'));
    // Let the DOM settle, then hand off to the browser's print dialog.
    setTimeout(() => { try { window.print(); } catch (e) { console.warn('print failed', e); } }, 60);
}

// Exposed to the results page: trigger a local CSV download.
function exportStudyCsv() {
    if (!lastStudyReport) return;
    const csv = buildStudyCsv(lastStudyReport);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `neurofocus_study_${lastStudyReport.student || 'S00'}_${lastStudyReport.subject}_${lastStudyReport.depth}_${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function paintResults() {
    const heroHost = document.getElementById('results-hero');
    if (!heroHost) return; // results DOM not mounted
    const values = computeResultDisplayValues();

    heroHost.innerHTML = buildHeroHTML(values);
    const metricsHost = document.getElementById('results-metrics');
    if (metricsHost) metricsHost.innerHTML = buildMetricsHTML(values);
    const achvHost = document.getElementById('results-achievements');
    if (achvHost) achvHost.innerHTML = buildAchievementsHTML();
    const nextGoalHost = document.getElementById('results-nextgoal');
    if (nextGoalHost) nextGoalHost.innerHTML = buildNextGoalHTML(values);

    // Study Mode: inject the reading + quiz split cards, reveal the CSV button.
    const studyHost = document.getElementById('results-study-reading');
    if (studyHost) {
        if (isStudyMode() && lastStudyReport) {
            studyHost.innerHTML = buildStudyReadingHTML(lastStudyReport) + buildStudyQuizHeaderHTML(lastStudyReport);
            studyHost.style.display = '';
        } else {
            studyHost.innerHTML = '';
            studyHost.style.display = 'none';
        }
    }
    const csvBtn = document.getElementById('btn-export-csv');
    if (csvBtn) csvBtn.style.display = (isStudyMode() && lastStudyReport) ? '' : 'none';
}

function renderResults() {
    hideBreathingPrompt();
    hideBreathingIntervention();

    if (liveSessionInMemory) {
        // A real session ran in this module instance: compute + persist it.
        commitLiveResults();
    } else if (!applySnapshotToMemory()) {
        // No local snapshot either (new device / cleared storage): fall back to
        // the newest cross-session history entry — cloud when signed in, local
        // mirror otherwise — so the page shows the most recent session instead
        // of zeros. Async: repaint once it lands.
        getSessionHistory(1).then((entries) => {
            const latest = Array.isArray(entries) && entries.length ? entries[entries.length - 1] : null;
            if (!latest || liveSessionInMemory) return;
            if (applyHistorySummaryToMemory(latest)) {
                paintResults();
                renderSessionDashboard();
            }
        }).catch(() => { /* offline + empty local mirror: zeros stand */ });
    }

    paintResults();
}

// --- Results Dashboard renderers (focus curve, halves compare, trend) ---

function svgEscapeNumber(value) {
    return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}

// Inline SVG focus curve for this session (no chart library, theme-aware via
// currentColor + CSS classes).
function renderSessionDashboard() {
    const curveHost = document.getElementById('dash-focus-curve');
    const badgeHost = document.getElementById('curve-halves-badge');
    const summary = lastSessionSummary;
    const samples = trainingAnalytics.focusSamples;

    if (curveHost) {
        if (samples.length < 5) {
            curveHost.innerHTML = `<p class="dash-empty">${langText('今次時間太短，畫唔到專注線。', 'This run was too short to draw a focus line.')}</p>`;
        } else {
            // Plot geometry: values span the full box (0 → bottom, 100 → top);
            // axis labels live in HTML outside the stretchy SVG so text never
            // distorts under preserveAspectRatio="none".
            const w = 600;
            const h = 190;
            const stepX = w / Math.max(1, samples.length - 1);
            const yOf = (v) => svgEscapeNumber(h - (Math.max(0, Math.min(100, v)) / 100) * h);
            const linePoints = samples.map((v, i) => `${svgEscapeNumber(i * stepX)},${yOf(v)}`).join(' ');
            const areaPoints = `0,${h} ${linePoints} ${w},${h}`;
            const stableY = yOf(FOCUS_TRAINING.stableThreshold);
            const grid = [25, 50, 75]
                .map((v) => `<line x1="0" y1="${yOf(v)}" x2="${w}" y2="${yOf(v)}" class="dash-curve-grid" />`)
                .join('');
            // X axis is real session time (samples arrive every FOCUS_SAMPLE_INTERVAL_MS).
            const totalMs = (samples.length - 1) * FOCUS_SAMPLE_INTERVAL_MS;
            curveHost.innerHTML = `
                <div class="curve-wrap">
                    <div class="curve-y-labels"><span>100</span><span>75</span><span>50</span><span>25</span><span>0</span></div>
                    <div class="curve-plot">
                        <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="dash-curve-svg" role="img" aria-label="focus curve">
                            ${grid}
                            <polygon points="${areaPoints}" class="dash-curve-area" />
                            <line x1="0" y1="${stableY}" x2="${w}" y2="${stableY}" class="dash-curve-threshold" />
                            <polyline points="${linePoints}" class="dash-curve-line" />
                        </svg>
                        <div class="curve-x-labels">
                            <span>0:00</span>
                            <span>${formatClock(totalMs / 2)}</span>
                            <span>${formatClock(totalMs)}</span>
                        </div>
                    </div>
                </div>
                <div class="dash-curve-legend">
                    <span class="dash-legend-line"></span>${langText('專注分數（%）', 'Focus score (%)')}
                    <span class="dash-legend-threshold"></span>${langText('穩定線', 'Steady line')} (${FOCUS_TRAINING.stableThreshold}%)
                </div>`;
        }
    }

    if (badgeHost) {
        if (summary) {
            const first = summary.firstHalfFocus || 0;
            const second = summary.secondHalfFocus || 0;
            const delta = second - first;
            let cls = 'is-flat';
            let arrow = '→';
            if (delta >= 3) { cls = 'is-up'; arrow = '↑'; }
            else if (delta <= -3) { cls = 'is-down'; arrow = '↓'; }
            badgeHost.innerHTML = `
                <span class="curve-halves-badge ${cls}">
                    <span class="dim">${langText('前半段', 'First half')}</span> ${first.toFixed(1)}
                    <span class="dim">→</span>
                    <span class="dim">${langText('後半段', 'Second half')}</span> ${second.toFixed(1)}
                    <b>${delta >= 0 ? '+' : ''}${delta.toFixed(1)} ${arrow}</b>
                </span>`;
        } else {
            badgeHost.innerHTML = '';
        }
    }
}

// Trend across recent sessions: focus-stability bars + recovery-time bars.
async function renderHistoryTrend() {
    const host = document.getElementById('dash-history-trend');
    if (!host) return;

    let history = [];
    try {
        history = await getSessionHistory(10);
    } catch (e) {
        history = [];
    }

    if (!Array.isArray(history) || history.length < 2) {
        host.innerHTML = `<p class="dash-empty">${langText('再做幾次，就會見到你嘅進度圖。', 'Do a few more runs and your progress chart will appear.')}</p>`;
        return;
    }

    // Each bar carries its exact value as a label so the numbers are readable
    // without hovering. A genuine zero (e.g. a focused session with no
    // distraction to recover from) is shown as a muted "—" so it doesn't look
    // like missing data.
    const bars = (values, formatter, zeroIsNoData = false) => {
        const max = Math.max(...values, 1);
        return values.map((v, i) => {
            const ratio = Math.max(0.06, v / max);
            const isLatest = i === values.length - 1;
            const isZero = zeroIsNoData && !(v > 0);
            const label = isZero ? '—' : formatter(v);
            return `<div class="dash-bar-wrap" title="${label}">
                <span class="dash-bar-value ${isLatest ? 'is-latest' : ''} ${isZero ? 'is-muted' : ''}">${label}</span>
                <div class="dash-bar ${isLatest ? 'is-latest' : ''} ${isZero ? 'is-muted' : ''}" style="height:${Math.round(ratio * 82)}%"></div>
            </div>`;
        }).join('');
    };

    // Keep only sessions that actually recorded a focus number, so old/partial
    // rows can't render as a confusing 0% bar.
    const usable = history.filter((s) => Number.isFinite(Number(s.focusedRatio)));
    const trendHistory = usable.length >= 2 ? usable : history;
    const focusValues = trendHistory.map((s) => Math.max(0, Math.min(100, Number(s.focusedRatio) || 0)));
    const recoveryValues = trendHistory.map((s) => Math.max(0, (Number(s.avgRecoveryMs) || 0) / 1000));

    // Headline: is the player recovering faster than their own recent average?
    let headline = '';
    const withRecovery = recoveryValues.filter((v) => v > 0);
    if (withRecovery.length >= 2) {
        const latest = recoveryValues[recoveryValues.length - 1];
        const previous = recoveryValues.slice(0, -1).filter((v) => v > 0);
        const prevAvg = previous.length ? previous.reduce((s, v) => s + v, 0) / previous.length : 0;
        if (latest > 0 && prevAvg > 0) {
            const diffPct = ((prevAvg - latest) / prevAvg) * 100;
            if (diffPct >= 5) {
                headline = `<div class="trend-headline is-up"><span class="trend-arrow">▲</span> ${langText(
                    `分心之後拉返專注，快咗 ${diffPct.toFixed(0)}%（同你之前幾次嘅平均比）`,
                    `You refocused ${diffPct.toFixed(0)}% faster than your recent average`
                )}</div>`;
            } else if (diffPct <= -5) {
                headline = `<div class="trend-headline is-down"><span class="trend-arrow">▼</span> ${langText(
                    `今次拉返專注慢咗 ${Math.abs(diffPct).toFixed(0)}%（同之前平均比）。好正常，繼續練`,
                    `You refocused ${Math.abs(diffPct).toFixed(0)}% slower than your recent average. That is normal, so keep training`
                )}</div>`;
            } else {
                headline = `<div class="trend-headline is-flat"><span class="trend-arrow">▶</span> ${langText(
                    '拉返專注嘅速度，同你最近嘅平均差唔多',
                    'Your time to refocus is close to your recent average'
                )}</div>`;
            }
        }
    }

    host.innerHTML = `
        ${headline}
        <div class="dash-trend-grid">
            <div class="dash-trend-block">
                <h4>${langText('專注穩定程度（%）', 'Focus steadiness (%)')}</h4>
                <div class="dash-bars">${bars(focusValues, (v) => `${v.toFixed(0)}%`)}</div>
            </div>
            <div class="dash-trend-block">
                <h4>${langText('拉返專注用咗幾耐（秒）', 'Time to refocus (seconds)')}</h4>
                <div class="dash-bars">${bars(recoveryValues, (v) => `${v.toFixed(1)}s`, true)}</div>
            </div>
        </div>
        <p class="dash-trend-note">${langText(`最近 ${trendHistory.length} 次，最右邊係今次。時間係 0，即係嗰次冇分心。`, `Your last ${trendHistory.length} runs. The rightmost is this one. A time of 0 means you did not drift in that run.`)}</p>`;
}

// Shared bar renderer for the trend charts (each bar labels its own value; a
// genuine zero can render as a muted "—" when zeroIsNoData is set).
function renderTrendBars(values, formatter, zeroIsNoData = false) {
    const max = Math.max(...values, 1);
    return values.map((v, i) => {
        const ratio = Math.max(0.06, v / max);
        const isLatest = i === values.length - 1;
        const isZero = zeroIsNoData && !(v > 0);
        const label = isZero ? '—' : formatter(v);
        return `<div class="dash-bar-wrap" title="${label}">
            <span class="dash-bar-value ${isLatest ? 'is-latest' : ''} ${isZero ? 'is-muted' : ''}">${label}</span>
            <div class="dash-bar ${isLatest ? 'is-latest' : ''} ${isZero ? 'is-muted' : ''}" style="height:${Math.round(ratio * 82)}%"></div>
        </div>`;
    }).join('');
}

// Study Mode cross-session trend. Tracks the two metrics that matter most for
// the focus-training claim (and the teacher's paper-vs-platform experiment):
//   • Reading focus stability % — sustained attention quality while studying.
//   • Distraction recovery time — the flagship "training works" evidence
//     (maps to the experiment's avgRecoveryMs metric).
// Quiz SCORE is deliberately NOT trended: the reviewed paper is fixed, so a
// rising score would reflect memorisation, not focus training. Score/accuracy
// stay in the per-session quiz card instead.
function renderStudyHistoryTrend() {
    const host = document.getElementById('dash-study-trend');
    if (!host) return;

    const history = getStudyHistory(12);
    if (!Array.isArray(history) || history.length < 2) {
        host.innerHTML = `<p class="dash-empty">${langText('再做一兩次學習模式，就會見到你嘅進度圖。', 'Do one or two more study runs and your progress chart will appear.')}</p>`;
        return;
    }

    const focusValues = history.map((s) => Math.max(0, Math.min(100, Number(s.readingFocusPct) || 0)));
    const recoveryValues = history.map((s) => Math.max(0, (Number(s.readingRecoveryMs) || 0) / 1000));

    // Headline: recovering faster than the student's own recent average?
    let headline = '';
    const withRecovery = recoveryValues.filter((v) => v > 0);
    if (withRecovery.length >= 2) {
        const latest = recoveryValues[recoveryValues.length - 1];
        const previous = recoveryValues.slice(0, -1).filter((v) => v > 0);
        const prevAvg = previous.length ? previous.reduce((s, v) => s + v, 0) / previous.length : 0;
        if (latest > 0 && prevAvg > 0) {
            const diffPct = ((prevAvg - latest) / prevAvg) * 100;
            if (diffPct >= 5) {
                headline = `<div class="trend-headline is-up"><span class="trend-arrow">▲</span> ${langText(
                    `溫習時分心之後拉返專注，快咗 ${diffPct.toFixed(0)}%（同你之前幾次嘅平均比）`,
                    `While studying, you refocused ${diffPct.toFixed(0)}% faster than your recent average`
                )}</div>`;
            } else if (diffPct <= -5) {
                headline = `<div class="trend-headline is-down"><span class="trend-arrow">▼</span> ${langText(
                    `今次拉返專注慢咗 ${Math.abs(diffPct).toFixed(0)}%（同之前平均比）。好正常，繼續練`,
                    `You refocused ${Math.abs(diffPct).toFixed(0)}% slower than your recent average. That is normal, so keep training`
                )}</div>`;
            } else {
                headline = `<div class="trend-headline is-flat"><span class="trend-arrow">▶</span> ${langText(
                    '拉返專注嘅速度，同你最近嘅平均差唔多',
                    'Your time to refocus is close to your recent average'
                )}</div>`;
            }
        }
    }

    host.innerHTML = `
        ${headline}
        <div class="dash-trend-grid">
            <div class="dash-trend-block">
                <h4>${langText('閱讀時嘅專注穩定程度（%）', 'Focus steadiness while reading (%)')}</h4>
                <div class="dash-bars">${renderTrendBars(focusValues, (v) => `${v.toFixed(0)}%`)}</div>
            </div>
            <div class="dash-trend-block">
                <h4>${langText('拉返專注用咗幾耐（秒）', 'Time to refocus (seconds)')}</h4>
                <div class="dash-bars">${renderTrendBars(recoveryValues, (v) => `${v.toFixed(1)}s`, true)}</div>
            </div>
        </div>
        <p class="dash-trend-note">${langText(`最近 ${history.length} 次學習模式，最右邊係今次。時間係 0，即係嗰次冇分心。小測每次都係同一份卷，分數會受記憶影響，所以唔放入進度圖。`, `Your last ${history.length} study runs. The rightmost is this one. A time of 0 means you did not drift. The quiz is the same paper every time, so memory affects the score and it is left out of this chart.`)}</p>`;
}

// Alias for compatibility if needed, but we should use ROUTER
function showResults() {
    // Build the study split report NOW, while studySession is still alive — the
    // navigation below unmounts the game page, which disposes (and nulls) it
    // before the results page can read it.
    if (isStudyMode() && studySession) {
        if (!CONFIG.gameEndTime || CONFIG.gameEndTime < CONFIG.gameStartTime) {
            CONFIG.gameEndTime = performance.now();
        }
        lastStudyReport = buildStudyReport();
    }
    if (typeof runtimeResultsHandler === 'function') {
        runtimeResultsHandler();
        return;
    }
    ROUTER.navigate('#results');
}

function updateLoadingStatus(msg) {
    console.log("[Loading Status] " + msg);
    const tLoaderText = document.querySelector('#transition-loader .loading-text');
    if (tLoaderText) tLoaderText.innerText = msg;
    
    const iLoaderText = document.querySelector('#initial-loader div:nth-child(2)');
    if (iLoaderText) iLoaderText.innerText = msg;
}

let lastFetchTime = 0;

function mergeUniqueQuestions(existing = [], incoming = [], maxCount = TOTAL_QUESTIONS) {
    const seen = new Set();
    const merged = [];

    [...existing, ...incoming].forEach((item) => {
        const normalized = normalizeQuestionItem(item);
        const signature = questionSignature(normalized);
        if (!signature || seen.has(signature)) return;
        seen.add(signature);
        merged.push(normalized);
    });

    return merged.slice(0, maxCount);
}

function handleStartupFailure(message) {
    console.error('[Game Startup Failed]', message);
    updateLoadingStatus(message);
    if (startupTimeoutId) {
        clearTimeout(startupTimeoutId);
        startupTimeoutId = null;
    }
    isGameActive = false;
    isWaitingForQuestions = false;
    isFetchingQuestion = false;
    lastFetchTime = 0;
    stopBGM();
    hideTransitionLoader();
    const questionPanel = document.getElementById('question-panel');
    if (questionPanel) questionPanel.style.display = 'none';
    if (typeof gameLoop !== 'undefined' && gameLoop?.isRunning) {
        gameLoop.stop();
    }
    leaveEEGMode(true);
    window.setTimeout(() => window.alert(message), 0);
    setState({ setupStep: 'mode', difficulty: null });
    window.location.hash = '#setup';
}

function getDifficultyProfile() {
    return DIFFICULTY_PROFILES[CONFIG.difficulty] || DIFFICULTY_PROFILES.easy;
}

function applySessionModeUI() {
    // Lets CSS reposition shared HUD pieces (voyage card) per mode.
    document.body.classList.toggle('challenge-session', isChallengeMode());
    document.body.classList.toggle('study-session', isStudyMode());
    document.body.classList.toggle('lab-session', isLabMode());
    const questionPanel = document.getElementById('question-panel');
    const scoreDisplay = document.getElementById('score-display');
    const streakDisplay = document.getElementById('streak-display');
    const scoreText = document.getElementById('score-text');
    const playTimeDisplay = document.getElementById('play-time-display');
    const trainingCountdownDisplay = document.getElementById('training-countdown-display');
    const trainingCountdownValue = document.getElementById('training-countdown-value');
    const speedDisplay = document.getElementById('speed-display');
    const distanceDisplay = document.getElementById('distance-display');
    const studyReader = document.getElementById('study-reader');

    // Sailing readouts exist in every mode except Study (no boat to read out).
    if (speedDisplay) speedDisplay.style.display = isStudyMode() ? 'none' : '';
    if (distanceDisplay) distanceDisplay.style.display = isStudyMode() ? 'none' : '';
    if (studyReader && !isStudyMode()) studyReader.style.display = 'none';

    if (isStudyMode() || isLabMode()) {
        if (questionPanel) questionPanel.style.display = 'none';
        if (scoreDisplay) scoreDisplay.style.display = 'none';
        if (streakDisplay) streakDisplay.style.display = 'none';
        if (playTimeDisplay) playTimeDisplay.style.display = 'none';
        if (trainingCountdownDisplay) trainingCountdownDisplay.style.display = 'none';
        return;
    }

    if (isTrainingMode()) {
        if (questionPanel) questionPanel.style.display = 'none';
        if (scoreDisplay) scoreDisplay.style.display = 'none';
        if (streakDisplay) streakDisplay.style.display = 'none';
        if (playTimeDisplay) playTimeDisplay.style.display = 'none';
        if (trainingCountdownDisplay) trainingCountdownDisplay.style.display = '';
        if (trainingCountdownDisplay) trainingCountdownDisplay.classList.remove('is-critical');
        if (trainingCountdownValue) trainingCountdownValue.textContent = GAME_STATS.formatTime(getTrainingSessionDurationMs()).substring(0, 5);
        if (scoreText) scoreText.textContent = langText('訓練', 'TRAIN');
        return;
    }

    if (questionPanel) questionPanel.style.display = 'none';
    if (scoreDisplay) scoreDisplay.style.display = '';
    if (streakDisplay) streakDisplay.style.display = '';
    if (playTimeDisplay) playTimeDisplay.style.display = '';
    if (trainingCountdownDisplay) trainingCountdownDisplay.style.display = 'none';
    if (scoreText) scoreText.textContent = '0/10';
}

function getAgeBandLabel(profile = getDifficultyProfile()) {
    return profile.ageBand[CONFIG.currentLang] || profile.ageBand.hk;
}

function questionSignature(item = {}) {
    if (item.type === 'stroop') {
        return `stroop::${String(item.word || '').toLowerCase()}::${String(item.displayColor || '').toLowerCase()}`;
    }
    const question = String(item.question || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const options = Array.isArray(item.options)
        ? item.options.map((option) => String(option || '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|')
        : '';
    return `${question}::${options}`;
}

function validateQuestionItem(item, seenSignatures = new Set()) {
    const reasons = [];
    const normalizedOptions = Array.isArray(item.options)
        ? item.options.map((option) => String(option || '').trim()).filter(Boolean)
        : [];

    // Stroop items validate on word/displayColor instead of question text length.
    if (item.type === 'stroop') {
        if (!item.word || String(item.word).trim().length === 0) reasons.push('stroop-missing-word');
        if (!/^#[0-9a-fA-F]{6}$/.test(String(item.displayColor || ''))) reasons.push('stroop-bad-color');
        if (normalizedOptions.length !== 4) reasons.push('option-count');
        if (new Set(normalizedOptions.map((option) => option.toLowerCase())).size !== 4) reasons.push('duplicate-options');
        if (!Number.isInteger(item.answer) || item.answer < 0 || item.answer > 3) reasons.push('answer-range');
        const stroopSignature = questionSignature(item);
        if (!stroopSignature || seenSignatures.has(stroopSignature)) reasons.push('duplicate-question');
        return { ok: reasons.length === 0, reasons, signature: stroopSignature };
    }

    if (!item.question || item.question.length < 6) reasons.push('question-too-short');
    if (normalizedOptions.length !== 4) reasons.push('option-count');
    if (new Set(normalizedOptions.map((option) => option.toLowerCase())).size !== 4) reasons.push('duplicate-options');
    if (!Number.isInteger(item.answer) || item.answer < 0 || item.answer > 3) reasons.push('answer-range');
    if (!item.explanation || item.explanation.length < (CONFIG.currentLang === 'hk' ? 8 : 18)) reasons.push('explanation-too-short');

    const bannedPatterns = /(all of the above|none of the above|以上皆是|以上皆非)/i;
    if (normalizedOptions.some((option) => bannedPatterns.test(option))) reasons.push('ambiguous-option');

    const signature = questionSignature(item);
    if (!signature || seenSignatures.has(signature)) reasons.push('duplicate-question');

    return {
        ok: reasons.length === 0,
        reasons,
        signature
    };
}

function finalizeQuestionBatch(items = [], count = 10) {
    const seenSignatures = new Set(questionBank.map(questionSignature));
    const accepted = [];

    items.forEach((item) => {
        const normalized = normalizeQuestionItem(item);
        const verdict = validateQuestionItem(normalized, seenSignatures);
        if (!verdict.ok) return;
        seenSignatures.add(verdict.signature);
        accepted.push(normalized);
    });

    const fallbackCandidates = getFallbackQuestions(Math.max(0, count - accepted.length));
    fallbackCandidates.forEach((fallback) => {
        if (accepted.length >= count) return;
        const verdict = validateQuestionItem(fallback, seenSignatures);
        if (!verdict.ok) return;
        seenSignatures.add(verdict.signature);
        accepted.push(fallback);
    });

    return accepted.slice(0, count);
}

async function fetchBatchQuestions(count = 10, isInitial = true) {
    const requestSessionId = activeGameSessionId;
    // Reset lock if it's been too long (e.g. > 15 seconds)
    if (isFetchingQuestion && (Date.now() - lastFetchTime > 15000)) {
        console.warn("Resetting fetch lock due to timeout");
        isFetchingQuestion = false;
    }

    if (isFetchingQuestion) return { ok: false, source: 'skipped', reason: 'fetch-in-progress' };
    isFetchingQuestion = true;
    lastFetchTime = Date.now();

    if (isInitial) updateLoadingStatus(I18N[CONFIG.currentLang].loading_ai_connect);

    try {
        console.info('[AI] Starting question fetch via proxy', {
            requestedCount: count,
            isInitial,
            difficulty: CONFIG.difficulty,
            language: CONFIG.currentLang
        });

        const controller = new AbortController();
        const timeoutMs = isInitial ? INITIAL_AI_TIMEOUT_MS : BACKGROUND_AI_TIMEOUT_MS;
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        // The prompt is built server-side by /api/questions.js; the browser only
        // sends the parameters and never sees the DeepSeek key.
        const response = await fetch(CONFIG.apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                count,
                difficulty: CONFIG.difficulty,
                lang: CONFIG.currentLang
            }),
            signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`API Error ${response.status}: ${errText}`);
        }

        if (isInitial) updateLoadingStatus(I18N[CONFIG.currentLang].loading_ai_parse);
        const data = await response.json();
        if (!data || data.ok === false) {
            throw new Error(data && data.reason ? `Proxy error: ${data.reason}` : "Proxy returned no questions");
        }

        const rawQuestions = Array.isArray(data.questions) ? data.questions : [];
        if (rawQuestions.length === 0) {
            throw new Error("AI returned empty question list");
        }

        // Client-side authoritative validation + fallback merge (defense in depth).
        const newQuestions = finalizeQuestionBatch(rawQuestions, count);

        if (requestSessionId !== activeGameSessionId) return;
        
        if (newQuestions.length === 0) {
            throw new Error("AI returned empty question list");
        }
        
        if (isInitial) {
            if (questionBank.length === 0) {
                questionBank = newQuestions;
                currentQuestionIndex = 0;
                if (isWaitingForQuestions || document.getElementById('question-panel').style.display !== 'none') {
                    loadQuestionFromBank();
                }
            } else {
                questionBank = mergeUniqueQuestions(questionBank, newQuestions, TOTAL_QUESTIONS);
                console.log("Question bank already active. Merging AI questions without replacing the live question.");
                if (isWaitingForQuestions) loadQuestionFromBank();
            }
        } else {
            questionBank = mergeUniqueQuestions(questionBank, newQuestions, TOTAL_QUESTIONS);
            console.log(`Background fetch loaded ${newQuestions.length} more questions.`);
            
            // Resume if user was waiting
            if (isWaitingForQuestions) {
                loadQuestionFromBank();
            }
        }
        
        if (isInitial) updateLoadingStatus(I18N[CONFIG.currentLang].loading_ai_ready);
        return { ok: true, source: 'ai', count: newQuestions.length };

    } catch (error) {
        console.warn("Fetch Questions Error:", error);
        if (requestSessionId !== activeGameSessionId) return;

        const lowerMessage = String(error?.message || error || '').toLowerCase();
        console.warn('[AI] Question fetch failed', {
            requestedCount: count,
            isInitial,
            difficulty: CONFIG.difficulty,
            language: CONFIG.currentLang,
            reason: error?.message || String(error)
        });
        if (lowerMessage.includes('401') || lowerMessage.includes('unauthorized') || lowerMessage.includes('missing deepseek_api_key') || lowerMessage.includes('server misconfiguration')) {
            updateLoadingStatus(langText('人工智能出題服務未設定好，已經改用內置題目。', 'The AI question service is not set up correctly. Using built-in questions instead.'));
        } else if (lowerMessage.includes('429')) {
            updateLoadingStatus(langText('人工智能出題服務太多人用，已經改用內置題目。', 'The AI question service is busy. Using built-in questions for now.'));
        } else if (lowerMessage.includes('abort')) {
            updateLoadingStatus(langText('人工智能出題等咗太耐，先用內置題目。', 'The AI question service took too long. Using built-in questions for now.'));
        } else if (lowerMessage.includes('empty question list') || lowerMessage.includes('missing questions') || lowerMessage.includes('invalid json')) {
            updateLoadingStatus(langText('人工智能出嘅題目格式有問題，已經改用內置題目。', 'The AI questions came back in the wrong format. Using built-in questions instead.'));
        }
        
        // If it's a timeout or network error, silently fall back
        if (isInitial) {
            console.log("Initial fetch failed. Using local fallback questions instantly.");
            if (questionBank.length === 0) {
                questionBank = getFallbackQuestions(INITIAL_PLAYABLE_QUESTIONS);
                currentQuestionIndex = 0;
                loadQuestionFromBank();
            }
        } else if (isWaitingForQuestions) {
            // If user is stuck waiting for background questions, give them fallback
            const needed = TOTAL_QUESTIONS - questionBank.length;
            if (needed > 0) {
                console.log(`Background fetch failed. Providing ${needed} local fallback questions to continue.`);
                questionBank = mergeUniqueQuestions(questionBank, getFallbackQuestions(needed), TOTAL_QUESTIONS);
                loadQuestionFromBank();
            }
        }
        return { ok: false, source: 'fallback', reason: error?.message || String(error) };
    } finally {
        isFetchingQuestion = false;
    }
}

function generateMockPuzzle(index = 0) {
    // Hard mode: every third fallback item is a real interactive Stroop task.
    if (CONFIG.difficulty === 'hard' && index % 3 === 2) {
        return generateStroopPuzzle(Math.floor(index / 3));
    }
    const localBank = {
        easy: {
            hk: [
                { q: "牛奶離開雪櫃後很快變壞，最直接原因是？", o: ["溫度升高", "顏色變白", "樽身變輕", "標籤褪色"], a: 0, e: "溫度升高會令細菌更快繁殖，其餘選項不直接影響變壞速度。", s: "生物判斷" },
                { q: "做水果冰時加鹽在冰旁邊，主要作用是？", o: ["令冰更冷", "令糖更甜", "令水變藍", "令水果更大"], a: 0, e: "鹽可令冰點下降，使冰混合物更冷。", s: "生活化學" },
                { q: "跑步後會更口渴，最合理原因是？", o: ["身體失水", "眼睛變大", "頭髮變短", "鞋變重"], a: 0, e: "流汗會令身體失水，所以會更口渴。", s: "身體科學" },
                { q: "哪種情況最可能令食物較快滋生細菌？", o: ["暖而潮濕", "凍而乾爽", "密封冷藏", "剛煮熟"], a: 0, e: "細菌通常在較暖和潮濕環境繁殖較快。", s: "生物常識" },
                { q: "如果今天是星期二，再過 2 天是星期幾？", o: ["星期三", "星期四", "星期五", "星期六"], a: 1, e: "星期二後兩天是星期四。", s: "時間推理" },
                { q: "一杯熱茶放著變涼，最可能是因為？", o: ["熱傳到周圍", "茶突然變少", "杯變透明", "空氣停止"], a: 0, e: "熱量會由較熱的茶傳到較冷的周圍環境。", s: "生活科學" },
                { q: "飯盒放室溫太久較易變味，最合理原因是？", o: ["微生物增多", "盒蓋變圓", "飯粒變大", "匙羹變冷"], a: 0, e: "室溫放太久會讓微生物更易繁殖，令食物變壞。", s: "食物安全" },
                { q: "切開蘋果後表面變啡，最接近哪種變化？", o: ["氧化反應", "結冰", "蒸發", "發光"], a: 0, e: "蘋果接觸空氣後會產生氧化，令表面變啡。", s: "生活化學" },
                { q: "洗手用肥皂比只用清水更有效，主因是？", o: ["較易帶走油污", "令手變長", "令水變暖", "令細菌變大"], a: 0, e: "肥皂能幫助油污和附著物被水帶走，所以較有效。", s: "健康科學" },
                { q: "雪櫃門常打開，食物較難保持低溫，因為？", o: ["暖空氣進入", "食物會變重", "燈光令冰溶化", "盒子會縮小"], a: 0, e: "開門時外面的暖空氣進入，會令內部溫度上升。", s: "熱傳遞" }
            ],
            en: [
                { q: "Milk spoils faster outside the fridge mainly because?", o: ["Higher temperature", "Whiter color", "Lighter bottle", "Faded label"], a: 0, e: "Warmer temperature helps bacteria grow faster, unlike the other changes.", s: "Biology Logic" },
                { q: "Why is salt added around ice when making ice cream?", o: ["It makes the ice colder", "It makes sugar sweeter", "It turns water blue", "It enlarges fruit"], a: 0, e: "Salt lowers the freezing point, so the ice mixture can get colder.", s: "Everyday Chemistry" },
                { q: "Why are you thirstier after running?", o: ["Your body lost water", "Your eyes got bigger", "Your hair got shorter", "Your shoes got heavier"], a: 0, e: "Sweating removes water from the body, so thirst increases.", s: "Body Science" },
                { q: "Which condition helps bacteria grow faster on food?", o: ["Warm and moist", "Cold and dry", "Sealed and chilled", "Freshly boiled"], a: 0, e: "Bacteria generally multiply faster in warm, moist places.", s: "Biology" },
                { q: "If today is Tuesday, what day is it in 2 days?", o: ["Wednesday", "Thursday", "Friday", "Saturday"], a: 1, e: "Two days after Tuesday is Thursday.", s: "Time Logic" },
                { q: "A hot cup of tea cools because?", o: ["Heat moves to the room", "The tea suddenly shrinks", "The cup turns clear", "Air stops moving"], a: 0, e: "Heat transfers from the hotter tea to the cooler surroundings.", s: "Daily Science" },
                { q: "Why does lunch left out too long taste bad sooner?", o: ["Microbes increase", "The box gets rounder", "The rice gets bigger", "The spoon gets colder"], a: 0, e: "Food left at room temperature lets microbes multiply more easily.", s: "Food Safety" },
                { q: "A cut apple turns brown mainly because of?", o: ["Oxidation", "Freezing", "Evaporation", "Glowing"], a: 0, e: "Exposure to air causes oxidation, which browns the cut surface.", s: "Everyday Chemistry" },
                { q: "Why is soap better than only water for washing hands?", o: ["It lifts oily dirt", "It makes hands longer", "It warms the water", "It enlarges germs"], a: 0, e: "Soap helps loosen oils and dirt so they can be washed away.", s: "Health Science" },
                { q: "Why does a fridge warm up when its door stays open?", o: ["Warm air enters", "Food gets heavier", "The light melts all ice", "Boxes shrink"], a: 0, e: "Opening the door lets warmer room air enter and raises the inside temperature.", s: "Heat Transfer" }
            ]
        },
        medium: {
            hk: [
                { q: "同量熱水與凍水混合後，溫度最可能？", o: ["介乎兩者之間", "高過熱水", "低過凍水", "完全不變"], a: 0, e: "混合後通常會達到介乎兩者之間的溫度平衡。", s: "熱平衡" },
                { q: "一株植物放入黑暗櫃兩日，最先受影響的是？", o: ["製造食物能力", "根即時消失", "葉即時透明", "泥土變金色"], a: 0, e: "缺少光線會先影響光合作用，即製造食物能力。", s: "植物科學" },
                { q: "感冒時多數不建議共用水樽，主因是？", o: ["可減少病菌傳播", "可令水更甜", "可令樽更輕", "可提高身高"], a: 0, e: "共用水樽會增加病菌經口水傳播的機會。", s: "健康推理" },
                { q: "實驗要比較肥料效果，哪項應保持相同？", o: ["植物品種與光照", "只改花盆顏色", "只改記錄字體", "只改澆水時間名"], a: 0, e: "要公平比較，應盡量固定植物種類與光照等條件。", s: "實驗設計" },
                { q: "若所有貓都是動物，而小白是貓，那麼？", o: ["小白不是動物", "小白是動物", "所有動物都是貓", "無法判斷"], a: 1, e: "小白屬於貓，而貓屬於動物，所以小白是動物。", s: "集合推理" },
                { q: "巴士 7:20 開出，45 分鐘後到站，時間是？", o: ["7:55", "8:05", "8:15", "8:25"], a: 1, e: "20 分加 45 分是 65 分，即 1 小時 5 分，所以是 8:05。", s: "時間推理" },
                { q: "同一杯水量下，哪種方法最能公平比較溶糖速度？", o: ["只改水溫", "同時改杯形和水溫", "同時改糖量和水量", "每次用不同匙"], a: 0, e: "要公平比較，應只改一個變量，例如水溫，其餘保持不變。", s: "變量控制" },
                { q: "兩片麵包中只有一片發霉，若條件幾乎相同，最應先檢查哪項差異？", o: ["保存濕度", "包裝顏色", "桌面花紋", "標籤字體"], a: 0, e: "霉菌生長和濕度關係大，應先檢查保存環境是否較潮濕。", s: "生物推理" },
                { q: "一杯冰水外壁出現小水珠，水最可能來自？", o: ["空氣中的水氣", "杯內漏水穿牆", "玻璃本身融化", "桌面冒出水"], a: 0, e: "冷杯令空氣中的水氣凝結成小水珠，並非杯內穿出。", s: "相變判讀" },
                { q: "要驗證植物是否需要陽光製造食物，較合理設計是？", o: ["同種植物分光暗組", "只看一株今天高不高", "只換花盆顏色", "只改記錄時間"], a: 0, e: "以同種植物分成有光和無光兩組，比較才較能驗證光照影響。", s: "實驗設計" }
            ],
            en: [
                { q: "If equal hot and cold water are mixed, the final temperature is usually?", o: ["Between the two", "Hotter than the hot water", "Colder than the cold water", "Exactly unchanged"], a: 0, e: "Mixing usually leads to a temperature between the two starting values.", s: "Heat Balance" },
                { q: "A plant is kept in darkness for two days. What is affected first?", o: ["Its food-making ability", "Its roots vanish", "Its leaves turn clear", "Its soil turns gold"], a: 0, e: "Without light, photosynthesis is affected first.", s: "Plant Science" },
                { q: "Why should sick classmates avoid sharing one water bottle?", o: ["It reduces germ spread", "It makes water sweeter", "It makes the bottle lighter", "It increases height"], a: 0, e: "Sharing bottles can spread germs through saliva.", s: "Health Logic" },
                { q: "To compare fertilizers fairly, what should stay the same?", o: ["Plant type and light", "Only pot color", "Only font in notes", "Only the name of watering time"], a: 0, e: "A fair test keeps important conditions such as plant type and light constant.", s: "Experiment Design" },
                { q: "If all cats are animals and Snowy is a cat, then?", o: ["Snowy is not an animal", "Snowy is an animal", "All animals are cats", "Unknown"], a: 1, e: "Snowy belongs to cats, and cats belong to animals, so Snowy is an animal.", s: "Set Logic" },
                { q: "A bus leaves at 7:20 and arrives 45 minutes later. What time is that?", o: ["7:55", "8:05", "8:15", "8:25"], a: 1, e: "20+45 gives 65 minutes, which is 1 hour and 5 minutes, so 8:05.", s: "Time Logic" },
                { q: "What is the fairest way to test whether warm water dissolves sugar faster?", o: ["Change only water temperature", "Change cup shape and temperature", "Change sugar and water amounts", "Use a different spoon each time"], a: 0, e: "A fair test changes one variable only, so temperature should change while the rest stays the same.", s: "Variable Control" },
                { q: "Only one of two bread slices grows mold. What difference is best to check first?", o: ["Storage humidity", "Package color", "Table pattern", "Label font"], a: 0, e: "Mold growth depends strongly on moisture, so humidity is the most useful difference to inspect.", s: "Biology Reasoning" },
                { q: "Drops appear outside a cup of ice water. Where did the water most likely come from?", o: ["Water vapor in the air", "Water leaking through the cup", "The glass melting", "The table creating water"], a: 0, e: "The cold surface causes water vapor in the air to condense into droplets.", s: "State Change" },
                { q: "How would you best test whether plants need sunlight to make food?", o: ["Split same plants into light and dark groups", "Look at one plant only once", "Change pot color only", "Change note-taking time only"], a: 0, e: "Using similar plants in light and dark groups is the clearest controlled comparison.", s: "Experiment Design" }
            ]
        },
        hard: {
            hk: [
                { q: "「紅」字用藍色顯示，代表「藍」的字體實際是？", o: ["紅色", "藍色", "綠色", "白色"], a: 0, e: "要看字體顏色，不是字面意思。", s: "閱讀陷阱" },
                { q: "以下哪個不是「不是圓形」？", o: ["圓形", "三角形", "正方形", "長方形"], a: 0, e: "雙重否定代表它其實是圓形。", s: "反向指令" },
                { q: "不要計算 48+27，只答共有多少個數字？", o: ["2", "4", "5", "6"], a: 1, e: "題目內有 4、8、2、7，共四個數字。", s: "隱藏指令" },
                { q: "規則是「選字數最少但不要選 A」，哪個符合？", o: ["A蘋果", "雨", "白雲", "海洋"], a: 1, e: "最短的是「雨」，而且不是 A。", s: "規則切換" },
                { q: "哪句與「所有方格都不是圓形」意思相同？", o: ["有些圓形是方格", "方格全都非圓形", "只有圓形是方格", "沒有方格存在"], a: 1, e: "它直接重述原句，其他都改變了意思。", s: "語句邏輯" },
                { q: "看到「不要選最右邊」後，再看到「改為選最右邊」，應選？", o: ["最左", "左二", "右二", "最右"], a: 3, e: "後面的指令覆蓋前面的指令。", s: "反向指令" },
                { q: "若後天是星期五，今天是星期幾？", o: ["星期三", "星期四", "星期五", "星期六"], a: 0, e: "後天是兩天後，所以今天是星期三。", s: "時間推理" },
                { q: "題末最重要：3, 6, 9, 12。請選最大的偶數。", o: ["3", "6", "9", "12"], a: 3, e: "要忽略前面節奏，直接看最後指令。", s: "隱藏指令" },
                { q: "題目叫你選第二長的詞，哪個正確？", o: ["山", "白雲", "微風聲", "深藍天空"], a: 2, e: "字數依次為 1、2、3、4，所以第二長是 3 字。", s: "閱讀理解" },
                { q: "若「不是所有人都遲到」為真，哪句必真？", o: ["全部遲到", "至少一人準時", "沒有人到場", "全部準時"], a: 1, e: "代表至少有一個人不是遲到。", s: "語句邏輯" }
            ],
            en: [
                { q: "The word 'BLUE' is shown in red. What is the actual text color?", o: ["Red", "Blue", "Green", "White"], a: 0, e: "You must read the display color, not the word meaning.", s: "Stroop Trap" },
                { q: "Which option is not 'not a circle'?", o: ["Circle", "Triangle", "Square", "Rectangle"], a: 0, e: "A double negative means the answer is the circle.", s: "Reverse Instruction" },
                { q: "Do not solve 48+27. How many digits appear there?", o: ["2", "4", "5", "6"], a: 1, e: "The digits are 4, 8, 2, and 7, so there are four digits.", s: "Hidden Instruction" },
                { q: "Rule: choose the shortest word but not A. Which fits?", o: ["A apple", "Rain", "Clouds", "Ocean"], a: 1, e: "Rain is the shortest non-A option.", s: "Rule Switching" },
                { q: "Which sentence matches 'All squares are not circles'?", o: ["Some circles are squares", "No square is a circle", "Only circles are squares", "Squares do not exist"], a: 1, e: "It restates the original meaning without changing it.", s: "Statement Logic" },
                { q: "First read 'Do not pick the far right', then 'Now pick the far right'. Choose?", o: ["Far left", "Left middle", "Right middle", "Far right"], a: 3, e: "The later instruction overrides the earlier one.", s: "Reverse Instruction" },
                { q: "If the day after tomorrow is Friday, what day is today?", o: ["Wednesday", "Thursday", "Friday", "Saturday"], a: 0, e: "Two days before Friday is Wednesday.", s: "Calendar Logic" },
                { q: "Most important: 3, 6, 9, 12. Pick the largest even number.", o: ["3", "6", "9", "12"], a: 3, e: "Ignore the setup and follow the final instruction exactly.", s: "Hidden Instruction" },
                { q: "Pick the second longest word. Which is correct?", o: ["Sun", "Cloud", "Breeze", "DeepBlue"], a: 2, e: "Lengths are 3, 5, 6, and 8, so Breeze is second longest.", s: "Reading Control" },
                { q: "If 'not everyone is late' is true, what must be true?", o: ["Everyone is late", "At least one is on time", "Nobody arrived", "Everyone is on time"], a: 1, e: "It means at least one person is not late.", s: "Statement Logic" }
            ]
        }
    };

    const difficultyBank = localBank[CONFIG.difficulty] || localBank.easy;
    const localeBank = CONFIG.currentLang === 'hk' ? difficultyBank.hk : difficultyBank.en;
    const qData = localeBank[index % localeBank.length];

    return normalizeQuestionItem({
        question: qData.q,
        options: qData.o,
        answer: qData.a,
        explanation: qData.e,
        skill: qData.s,
        ageBand: getAgeBandLabel(),
        validation: qData.e,
        source: 'fallback',
        isMock: true
    });
}

function compactText(value, maxLength) {
    const normalized = String(value || '')
        .replace(/\s+/g, ' ')
        .trim();

    if (!Number.isFinite(maxLength) || maxLength <= 0) {
        return normalized;
    }

    return normalized.slice(0, maxLength);
}

function normalizeQuestionItem(item = {}) {
    const isHk = CONFIG.currentLang === 'hk';
    const explanationLimit = isHk ? 60 : 140;
    const profile = getDifficultyProfile();

    const normalized = {
        question: compactText(item.question),
        options: Array.isArray(item.options)
            ? item.options.slice(0, 4).map((option) => compactText(option))
            : [],
        answer: Number.isInteger(item.answer) ? item.answer : 0,
        explanation: compactText(item.explanation || '', explanationLimit),
        skill: compactText(item.skill || langText('邏輯推理', 'Logic'), isHk ? 10 : 24),
        ageBand: compactText(item.ageBand || getAgeBandLabel(profile), isHk ? 10 : 24),
        validation: compactText(item.validation || item.explanation || '', explanationLimit),
        source: item.source || 'ai'
    };

    // Stroop items carry the stimulus word and its display color through.
    if (item.type === 'stroop') {
        normalized.type = 'stroop';
        normalized.word = compactText(item.word, 12);
        normalized.displayColor = String(item.displayColor || '').trim();
    }

    return normalized;
}

function renderPuzzle(data) {
    const qPanel = document.getElementById('question-panel');
    qPanel.style.display = 'block'; // Show panel if hidden
    const qHeader = document.getElementById('question-header');
    qHeader.textContent = I18N[CONFIG.currentLang].puzzle_title;
    const qSkill = document.getElementById('question-skill-chip');
    const qBand = document.getElementById('question-band-chip');

    const qText = document.getElementById('question-text');
    const qOptions = document.getElementById('question-options');

    if (qSkill) qSkill.textContent = data.skill || langText('邏輯推理', 'Logic');
    if (qBand) qBand.textContent = data.ageBand || getAgeBandLabel();

    clearStroopTimer();
    const isStroop = data.type === 'stroop';

    if (isStroop) {
        // Show the conflicting word in its display color, plus a small swatch
        // so the hue stays identifiable for color-blind players.
        qText.textContent = '';
        qText.classList.add('stroop-word');
        const instruction = document.createElement('span');
        instruction.className = 'stroop-instruction';
        instruction.textContent = data.question;
        const wordEl = document.createElement('span');
        wordEl.className = 'stroop-stimulus';
        wordEl.textContent = data.word;
        wordEl.style.color = data.displayColor;
        const swatch = document.createElement('span');
        swatch.className = 'stroop-swatch';
        swatch.style.background = data.displayColor;
        wordEl.appendChild(swatch);
        qText.appendChild(instruction);
        qText.appendChild(wordEl);
    } else {
        qText.classList.remove('stroop-word');
        qText.style.color = '';
        qText.textContent = data.question;
    }

    qOptions.innerHTML = '';

    data.options.forEach((opt, index) => {
        const btn = document.createElement('button');
        btn.className = 'option-btn';
        btn.textContent = opt;
        // Pass all buttons to checkAnswer so we can highlight correct one
        btn.onclick = () => {
            clearStroopTimer();
            checkAnswer(index, data.answer, btn, qOptions.children);
        };
        qOptions.appendChild(btn);
    });

    if (isStroop) {
        startStroopCountdown(data);
    }

    // Study quiz: stamp when this question appeared so checkAnswer can log the
    // time taken and the focus level while answering.
    if (isStudyQuiz() && studySession) {
        studySession.currentQStartMs = performance.now();
    }
}

// Time pressure is what makes Stroop a focus task: run a visible countdown
// and treat expiry as a wrong answer.
function startStroopCountdown(data) {
    const timerEl = document.getElementById('question-timer');
    const deadline = performance.now() + STROOP_TIME_LIMIT_MS;
    if (timerEl) timerEl.classList.add('stroop-active');

    const tick = () => {
        const remainingMs = deadline - performance.now();
        if (remainingMs <= 0) {
            clearStroopTimer();
            handleStroopTimeout(data);
            return;
        }
        if (timerEl) {
            timerEl.textContent = `⏱ ${Math.ceil(remainingMs / 1000)}${langText(' 秒', ' s')}`;
            timerEl.classList.toggle('is-urgent', remainingMs <= 3000);
        }
    };
    tick();
    stroopTimerId = setInterval(tick, 200);
}

function handleStroopTimeout(data) {
    const options = document.querySelectorAll('.option-btn');
    options.forEach((opt) => (opt.disabled = true));

    playWrongSound();
    CONFIG.streak = 0;
    updateStreakDisplay();

    if (options[data.answer]) {
        options[data.answer].style.background = '#4eff4e';
        options[data.answer].style.color = 'black';
    }

    CONFIG.wrongAnswers.push({
        question: `${data.question} [${data.word}]`,
        userChoice: langText('（超時，未有作答）', '(ran out of time)'),
        correctChoice: data.options[data.answer],
        explanation: data.explanation
    });

    setTimeout(() => {
        currentQuestionIndex++;
        loadQuestionFromBank();
    }, 2000);
}

function checkAnswer(selectedIndex, correctIndex, btn) {
    const options = document.querySelectorAll('.option-btn');
    options.forEach(opt => opt.disabled = true); // Disable all

    const currentQ = questionBank[currentQuestionIndex];

    // Study quiz: record time on this question + focus while answering.
    if (isStudyQuiz() && studySession) {
        studySession.quizAnswers.push({
            index: currentQuestionIndex,
            timeMs: Math.max(0, Math.round(performance.now() - (studySession.currentQStartMs || performance.now()))),
            focusAtAnswer: Math.round(getEffectiveFocusLevel(performance.now())),
            correct: selectedIndex === correctIndex
        });
    }

    if (selectedIndex === correctIndex) {
        playCorrectSound();
        CONFIG.streak++;
        updateStreakDisplay();

        btn.style.background = '#4eff4e';
        btn.style.color = 'black';
        btn.textContent += ` (${I18N[CONFIG.currentLang].correct})`;
        
        // Update Score
        CONFIG.score++;
        const scoreEl = document.getElementById('score-text');
        if (scoreEl) {
            updateDigitDisplay(scoreEl, `${CONFIG.score}/10`);
        }
        
        // Wait 2s then next
        setTimeout(() => {
            currentQuestionIndex++;
            loadQuestionFromBank();
        }, 2000);
    } else {
        playWrongSound();
        CONFIG.streak = 0;
        updateStreakDisplay();

        btn.style.background = '#ff4e4e';
        btn.textContent += ` (${I18N[CONFIG.currentLang].incorrect})`;
        
        // Highlight correct one
        options[correctIndex].style.background = '#4eff4e';
        options[correctIndex].style.color = 'black';

        // Record Wrong Answer
        CONFIG.wrongAnswers.push({
            question: currentQ.question,
            userChoice: currentQ.options[selectedIndex],
            correctChoice: currentQ.options[correctIndex],
            explanation: currentQ.explanation
        });

        // Wait 2s then next
        setTimeout(() => {
            currentQuestionIndex++;
            loadQuestionFromBank();
        }, 2000);
    }
}

function updateStreakDisplay() {
    const streakDisplay = document.getElementById('streak-display');
    const streakCount = document.getElementById('streak-count');
    if (!streakDisplay || !streakCount) return;
    
    if (CONFIG.streak > 1) {
        streakDisplay.classList.remove('hidden');
        streakCount.textContent = 'x' + CONFIG.streak;
        
        // Add pop effect
        streakDisplay.style.transform = 'scale(1.2)';
        setTimeout(() => {
            streakDisplay.style.transform = 'scale(1)';
        }, 200);
        
        // Reset animation
        streakCount.style.animation = 'none';
        streakCount.offsetHeight; /* trigger reflow */
        streakCount.style.animation = 'pulse 0.5s';
        
        // Play streak sound
        if (CONFIG.streak % 3 === 0) {
             playTone(1000 + (CONFIG.streak * 50), 'triangle', 0.3);
        }
    } else {
        streakDisplay.classList.add('hidden');
        streakDisplay.style.transform = 'scale(0.8)';
    }
}

// --- 3D Scene (Three.js) ---
let boatLoadedResolve;
const boatLoadedPromise = new Promise(resolve => boatLoadedResolve = resolve);

let assetsLoadedResolve;
const assetsLoadedPromise = new Promise(resolve => assetsLoadedResolve = resolve);

function init3DScene() {
    const sceneSessionId = activeGameSessionId;
    // 0. Initialize Loading Manager
    loadingManager = new THREE.LoadingManager();
    loadingManager.onLoad = () => {
        console.log("All assets loaded via LoadingManager (Internal Track).");
        // assetsLoadedResolve will be called via Promise.all below
    };
    loadingManager.onProgress = (url, itemsLoaded, itemsTotal) => {
        console.log(`[Loading] ${url} (${itemsLoaded}/${itemsTotal})`);
    };
    loadingManager.onError = (url) => {
        console.error('[Loading] There was an error loading ' + url);
    };

    // 1. Scene Setup
    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xaaccff, 0.005); 

    // 2. Camera
    camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 1, 2000000);
    camera.position.set(20, 11, 36);
    
    // 3. Renderer
    const compactViewport = isCompactViewport();
    
    renderer = new THREE.WebGLRenderer({
        antialias: PERFORMANCE_PROFILE.antialias,
        alpha: true,
        powerPreference: 'high-performance'
    }); 
    applyRenderScale();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x06101d, 1);
    
    // Physically Correct Lights & Tone Mapping
    renderer.physicallyCorrectLights = true; 
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0; // Adjusted for HDR as requested
    renderer.outputColorSpace = THREE.SRGBColorSpace; // Force sRGB
    
    renderer.shadowMap.enabled = PERFORMANCE_PROFILE.enableShadows;
    renderer.shadowMap.type = PERFORMANCE_PROFILE.enableShadows ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
    document.getElementById('canvas-container').appendChild(renderer.domElement);

    // Setup Post-Processing (Bloom + SMAA)
    setupPostProcessing();

    // 4. Controls - Free view disabled (Locked Follow)
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.enableRotate = false; // Disable user rotation
    controls.enableZoom = false;   // Disable user zoom
    controls.enablePan = false;    // Disable user pan
    controls.minDistance = 10;
    controls.maxDistance = 100;
    controls.maxPolarAngle = Math.PI / 2 - 0.05; 
    controls.target.set(0.6, 2.8, -1.2);
    // ...

    // 5. Lighting
    // Ambient Light (Base) - Reduced for HDR contrast
    ambientLight = new THREE.AmbientLight(0xffffff, 0.5); 
    scene.add(ambientLight);

    // Directional Light (Sun/Moon)
    directionalLight = new THREE.DirectionalLight(0xfff0dd, 2.0); // Warm sun
    directionalLight.position.set(50, 50, -50); // Angle for shadows
    directionalLight.castShadow = PERFORMANCE_PROFILE.enableShadows;
    
    // Optimized Shadow Settings
    directionalLight.shadow.mapSize.width = PERFORMANCE_PROFILE.shadowMapSize;
    directionalLight.shadow.mapSize.height = PERFORMANCE_PROFILE.shadowMapSize;
    directionalLight.shadow.bias = -0.00005; 
    directionalLight.shadow.camera.near = 0.5;
    directionalLight.shadow.camera.far = 500;
    directionalLight.shadow.camera.left = -100;
    directionalLight.shadow.camera.right = 100;
    directionalLight.shadow.camera.top = 100;
    directionalLight.shadow.camera.bottom = -100;
    scene.add(directionalLight);

    // 6. Environment & Water
    setupRimLight(); // Initialize Rim Light & Moon
    const texturesPromise = loadTextures(); // Start loading textures
    const envPromise = setupEnvironment(); // HDRI & Water Logic

    // Wait for ALL core assets including HDRI to prevent "coating pop-in" (塗層) during gameplay
    Promise.all([texturesPromise, boatLoadedPromise, envPromise])
        .then(() => {
             console.log("Promise.all complete: Textures, Boat, and HDRI loaded.");
             if (assetsLoadedResolve) assetsLoadedResolve();
        })
        .catch(err => {
             console.error("Asset Load Failed", err);
             // Resolve anyway to prevent hang
             if (assetsLoadedResolve) assetsLoadedResolve();
        });


    // 7. Load Boat (GLB)
    const loader = new GLTFLoader(loadingManager);
    const modelLoadStart = performance.now();
    updateLoadingStatus(I18N[CONFIG.currentLang].loading_boat);
    console.log("Starting model load: assets/EGGShip2.glb");
    
    loader.load(
        ASSET_URLS.boat,
        function (gltf) {
            if (sceneSessionId !== activeGameSessionId) return;
            const loadTime = performance.now() - modelLoadStart;
            console.log(`[Performance] Model loaded in ${loadTime.toFixed(2)}ms`);

            if (!gltf.scene || gltf.scene.children.length === 0) {
                console.warn('Boat GLB is empty. Switching to procedural fallback boat.');
                boat = createFallbackBoat();
                boat.position.y = -0.35;
                scene.add(boat);
                if (boatLoadedResolve) boatLoadedResolve(boat);
                return;
            }
            
            boat = gltf.scene;
            if (boatLoadedResolve) boatLoadedResolve(boat);
            boat.position.y = -0.5;
            boat.scale.set(3, 3, 3);

            // Add Depth Shadow (Simulate darker water near boat)
            try {
                const shadowTex = createShadowTexture();
                const shadowGeo = new THREE.PlaneGeometry(3.5, 8); // Scaled by boat (3x) -> ~10x24 world units
                const shadowMat = new THREE.MeshBasicMaterial({
                    map: shadowTex,
                    transparent: true,
                    opacity: 0.7,
                    depthWrite: false,
                    side: THREE.DoubleSide
                });
                const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
                shadowPlane.rotation.x = -Math.PI / 2;
                shadowPlane.position.y = 0.2; // Relative to boat (which is at -0.5). 0.2 means -0.5 + 0.2*3? No.
                // Boat is scaled 3x. Position is also scaled? No, position is local.
                // Boat world Y is -0.5.
                // If I put shadow at local Y = 0.1, it will be at -0.5 + 0.3 = -0.2 (World).
                // Water is at -0.5.
                // I want shadow at -0.6 (World).
                // So -0.5 + localY * 3 = -0.6 => localY * 3 = -0.1 => localY = -0.033.
                // Let's put it at local Y = 0.05 to be slightly above water?
                // Wait, if water is transparent, shadow BELOW water is better?
                // If shadow is at -0.6 (World), it is BELOW water (-0.5).
                // Since water has alpha 0.8, we can see through it.
                // A dark plane at -1.0 (World) -> localY = (-1.0 - (-0.5)) / 3 = -0.16.
                shadowPlane.position.y = -0.2; 
                boat.add(shadowPlane);
            } catch (e) {
                console.warn("Failed to add boat shadow", e);
            }

            // Animation Support
            if (gltf.animations && gltf.animations.length > 0) {
                mixer = new THREE.AnimationMixer(boat);
                gltf.animations.forEach((clip) => {
                    mixer.clipAction(clip).play();
                });
                console.log(`[Animation] Loaded and playing ${gltf.animations.length} animations`);
            }
            
            // Ensure consistent materials and shadow properties
            boat.traverse(function (child) {
                if (child.isMesh) {
                    child.castShadow = PERFORMANCE_PROFILE.enableShadows;
                    child.receiveShadow = PERFORMANCE_PROFILE.enableShadows;
                    // Preserve original materials but ensure they handle lights correctly
                    if (child.material) {
                        child.material.needsUpdate = true;
                        
                        // Fix for PBR darkness
                        child.material.envMapIntensity = 1.0; 
                        if (child.material.emissive && child.material.emissiveIntensity !== undefined) {
                            child.material.emissiveIntensity = 0.18;
                        }
                        
                        // Adjust Roughness/Metalness if too dark/absorbent
                        if (child.material.roughness !== undefined) {
                            // Ensure it's not perfectly smooth (0) or perfectly rough (1) if undefined
                            // child.material.roughness = Math.max(0.5, child.material.roughness); 
                        }
                        
                        // Fix for missing maps or black textures if any
                        if (child.material.map) child.material.map.encoding = THREE.sRGBEncoding;
                        if (child.material.emissiveMap) child.material.emissiveMap.encoding = THREE.sRGBEncoding;
                    }
                }
                // Handle potential collision meshes (hide them if they are just for physics)
                if (child.name.toLowerCase().includes('collision') || child.name.toLowerCase().includes('collider')) {
                    child.visible = false;
                }
            });
            scene.add(boat);
            console.log("Model added to scene with scale (3,3,3) and Y-offset -0.5");
        },
        undefined,
        function (error) {
            if (sceneSessionId !== activeGameSessionId) return;
            console.error('Error loading boat model:', error);
            boat = createFallbackBoat();
            boat.position.y = -0.35;
            scene.add(boat);
            
            if (boatLoadedResolve) boatLoadedResolve(boat);
            console.warn("Boat model unavailable. Using procedural fallback boat.");
        }
    );

    // 8. Environment - CLEANED UP
    // createFloatingIslands();  <-- Removed per request
    // createBalloons();         <-- Removed per request
    // setupSkySystem();         <-- DISABLED: Conflicts with HDRI

    // Setup Rim Light for Night Mode
    setupRimLight();
    setupBoatParticles();

    // Voyage route: glowing lane + lighthouse checkpoint islands.
    initVoyage(scene, THREE, PERFORMANCE_PROFILE);

    // 9. Resize Handler
    window.addEventListener('resize', onWindowResize);

    // Expose for Testing
    window.EEG_APP = {
        scene,
        camera,
        renderer,
        getBoat: () => boat,
        togglePrecisionTest: () => TEST_PANEL.toggle()
    };

    // Demo/dev-only hooks: let the booth crew (or an automated test) fire the
    // new gameplay beats on demand without waiting for a real focus streak.
    if (DEMO_MODE) {
        window.EEG_APP.debug = {
            earnStar: () => earnFlowStar(),
            getFlowState: () => ({
                charge: trainingAnalytics.flowCharge,
                stars: trainingAnalytics.flowStars
            }),
            // Pin the weather (0 = clear, 1 = full mist); pass null to hand
            // control back to the focus signal.
            setGloom: (value) => {
                weatherGloomHold = value === null ? null : THREE.MathUtils.clamp(Number(value) || 0, 0, 1);
            },
            getWeather: () => ({ gloom: weatherGloom, target: weatherGloomTarget, hold: weatherGloomHold }),
            triggerBreathing: () => {
                if (isGameActive && !trainingAnalytics.interventionActive) {
                    startBreathingIntervention(performance.now());
                }
            },
            // Pin the golden moment on/off without a headset (booth demo /
            // testing); pass null to hand control back to the live EEG signal.
            setGolden: (value) => {
                goldenHold = value === null ? null : Boolean(value);
            },
            getGolden: () => ({ level: goldenLevel, target: goldenTarget, hold: goldenHold, timeMs: trainingAnalytics.goldenTimeMs }),
            // Jump the boat forward (metres) to reach route landmarks quickly.
            teleport: (metres) => {
                if (boat) boat.position.z -= Math.max(0, Number(metres) || 0);
            },
            getVoyage: () => getVoyageStats(boat ? boat.position.z : 0)
        };
    }
}

// --- Sky System ---
let sky, sun;
let stars;

function setupSkySystem() {
    // DISABLED: Procedural Sky conflicts with HDRI
    console.log("Sky system disabled in favor of HDRI.");
}



// --- Rim Light (Night Visibility) ---
let rimLight;
let moonMesh;
let hemisphereLight;

function setupRimLight() {
    // A blueish backlight to outline the boat in the dark
    rimLight = new THREE.SpotLight(0xaaccff, 0); // Start off (intensity 0)
    rimLight.position.set(0, 20, 20); // Behind and above
    rimLight.target.position.set(0, 0, 0); // Point at center (boat)
    rimLight.angle = Math.PI / 4;
    rimLight.penumbra = 0.5; // Soft edges
    rimLight.decay = 2;
    rimLight.distance = 100;
    
    // Do not cast shadow to save perf, just highlight
    rimLight.castShadow = false;
    
    scene.add(rimLight);
    scene.add(rimLight.target);
    
    // Setup Hemisphere Light (Hidden by default)
    hemisphereLight = new THREE.HemisphereLight(0x000000, 0x000000, 0.0);
    scene.add(hemisphereLight);
}

// --- Boat Lighting (Legacy) ---
let boatSpotLight;
let boatVolumetricCone;

function setupBoatLighting() {
    // Spotlight
    boatSpotLight = new THREE.SpotLight(0xffffff, 50); // High intensity for GLTF/PBR
    boatSpotLight.angle = Math.PI / 6;
    boatSpotLight.penumbra = 0.2;
    boatSpotLight.decay = 2;
    boatSpotLight.distance = 200;
    boatSpotLight.castShadow = true;
    boatSpotLight.shadow.mapSize.width = 1024;
    boatSpotLight.shadow.mapSize.height = 1024;
    
    // Parent to boat when boat is loaded, but for now just create it.
    // We will attach it in the animate loop or when boat is ready.
}

let composer;
let pmremGenerator;

function setupPostProcessing() {
    if (isCompactViewport() || !PERFORMANCE_PROFILE.usePostProcessing) {
        composer = null;
        return;
    }

    const renderScene = new RenderPass(scene, camera);

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 1.5, 0.4, 0.85);
    bloomPass.threshold = 0.82; // Only very bright things bloom
    bloomPass.strength = BLOOM_BASE_STRENGTH;   // Lighter bloom (perf)
    bloomPass.radius = 0.4;     // Blur radius
    bloomPassRef = bloomPass;   // expose to the game loop for flow-state boost

    // The composer renders into an offscreen target, which bypasses the
    // renderer's own MSAA. On WebGL2 we hand the composer a multisampled
    // target instead, which also lets us drop the (more expensive) SMAA pass.
    const drawSize = renderer.getDrawingBufferSize(new THREE.Vector2());
    const msaaSamples = renderer.capabilities.isWebGL2 ? PERFORMANCE_PROFILE.msaaSamples : 0;
    const composerTarget = new THREE.WebGLRenderTarget(drawSize.width, drawSize.height, {
        samples: msaaSamples,
        type: THREE.HalfFloatType
    });

    composer = new EffectComposer(renderer, composerTarget);
    composer.addPass(renderScene);
    composer.addPass(bloomPass);
    if (!msaaSamples) {
        // WebGL1 fallback only: SMAA as the final AA pass.
        const smaaPass = new SMAAPass(drawSize.width, drawSize.height);
        composer.addPass(smaaPass);
    }
    // Normalize sizes (composer tracks CSS px + pixel ratio internally, while
    // our target was created at drawing-buffer size). setSize keeps `samples`.
    composer.setSize(window.innerWidth, window.innerHeight);
}

function loadTextures() {
    updateLoadingStatus(I18N[CONFIG.currentLang].loading_water);
    console.log("Loading Advanced Ocean Textures...");
    const loader = new THREE.TextureLoader(loadingManager);
    const applyRepeat = (tex) => {
        if (!tex) return tex;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        return tex;
    };
    
    // Create Promises for each texture load
    const p1 = new Promise(resolve => {
        waterNormalTexture = loader.load(ASSET_URLS.waterNormal, (tex) => {
            applyRepeat(tex);
            tex.repeat.set(4, 4);
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.anisotropy = Math.min(renderer?.capabilities?.getMaxAnisotropy?.() || 1, isCompactViewport() ? 4 : 12);
            resolve(tex);
        }, undefined, () => {
            console.warn('[assets] water normal texture failed, using generated placeholder');
            const fallback = new THREE.Texture();
            waterNormalTexture = fallback;
            resolve(fallback);
        });
    });

    const p2 = new Promise(resolve => {
        foamTexture = loader.load(ASSET_URLS.splash, (tex) => {
            applyRepeat(tex);
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.anisotropy = Math.min(renderer?.capabilities?.getMaxAnisotropy?.() || 1, isCompactViewport() ? 4 : 8);
            resolve(tex);
        }, undefined, () => {
            console.warn('[assets] foam texture failed, reusing water normal texture');
            foamTexture = waterNormalTexture || new THREE.Texture();
            resolve(foamTexture);
        });
    });

    const p3 = new Promise(resolve => {
        splashTexture = loader.load(ASSET_URLS.splash, (tex) => {
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.anisotropy = Math.min(renderer?.capabilities?.getMaxAnisotropy?.() || 1, isCompactViewport() ? 4 : 8);
            resolve(tex);
        }, undefined, () => {
            console.warn('[assets] splash texture failed, using foam fallback texture');
            splashTexture = foamTexture || waterNormalTexture || new THREE.Texture();
            resolve(splashTexture);
        });
    });
    
    // Return Promise.all for tracking
    return Promise.all([p1, p2, p3]);
}

// --- Dual-Layer Plane Wake System ---
const splashPlanes = [];
const foamPlanes = [];
let cameraLight;
const splashPlaneGeometry = new THREE.PlaneGeometry(3.6, 3.6);
const wakePlaneGeometry = new THREE.PlaneGeometry(3.2, 3.2);
// Stern wash ribbon: narrow ACROSS the path (x), long ALONG it (y). Segments
// are dropped in world space aligned with the hull's heading and overlap the
// previous one, so they read as one continuous band instead of loose blobs.
const trailPlaneGeometry = new THREE.PlaneGeometry(2.4, 7.5);
let trailSpawnAccumM = 0;

function setupBoatParticles() {
    // Clear old system if exists
    if (boatParticles) {
        scene.remove(boatParticles);
        boatParticles = null;
    }
    particleData.length = 0;

    // Clear Dual-Layer System
    for (const p of splashPlanes) {
        scene.remove(p.mesh);
        p.mesh.material.dispose();
    }
    splashPlanes.length = 0;
    
    for (const p of foamPlanes) {
        scene.remove(p.mesh);
        p.mesh.material.dispose();
    }
    foamPlanes.length = 0;

    // Initialize Camera Light (Headlamp)
    if (!cameraLight) {
        cameraLight = new THREE.DirectionalLight(0xffffff, 1.5);
        cameraLight.castShadow = false; // Performance
        scene.add(cameraLight);
    }
}

function updateParticles(delta, speed) {
    // 1. Update Camera Light (Headlamp)
    if (cameraLight && camera) {
        cameraLight.position.copy(camera.position);
        // Make it shine in the direction the camera is looking
        const camDir = new THREE.Vector3();
        camera.getWorldDirection(camDir);
        cameraLight.target.position.copy(camera.position).add(camDir);
        cameraLight.target.updateMatrixWorld();
    }

    if (!boat) return;

    // 2. Spawn Logic
    // Only spawn if moving
    if (speed > 1.0) {
        const time = performance.now() / 1000;
        const speedRatio = Math.min(speed / (CONFIG.MAX_SHIP_SPEED / 3.6), 1);
        // Faster hull = bigger, whiter wash. Applied to every spawn below.
        const wakeScale = 0.75 + speedRatio * 0.7;

        // --- System C: Stern wash ribbon (world-fixed, heading-aligned) ---
        // A segment every ~3m, aligned with the hull's heading at the moment it
        // was shed. Segments overlap lengthwise, start at hull width, then only
        // WIDEN (never lengthen) while fading — a turning boat leaves one
        // continuous curved band of wash, the way a real stern wake spreads.
        trailSpawnAccumM += speed * delta;
        const trailStepM = 3.2 / Math.max(0.4, PERFORMANCE_PROFILE.particleMultiplier * qualityParticleScale);
        if (trailSpawnAccumM >= trailStepM) {
            trailSpawnAccumM = 0;
            const material = new THREE.MeshBasicMaterial({
                map: foamTexture,
                transparent: true,
                opacity: 0,
                depthWrite: false,
                blending: THREE.NormalBlending,
                side: THREE.DoubleSide
            });
            const mesh = new THREE.Mesh(trailPlaneGeometry, material);
            const sternOffset = new THREE.Vector3((Math.random() - 0.5) * 0.7, 0, 9.0).applyEuler(boat.rotation);
            mesh.position.copy(boat.position).add(sternOffset);
            mesh.position.y = 0.05;
            // rotation.x lays the plane on the water; rotation.z aligns its long
            // axis with the hull's heading (euler XYZ: z applies first).
            mesh.rotation.set(-Math.PI / 2, 0, boat.rotation.y);
            mesh.scale.set(0.62 + speedRatio * 0.3, 1, 1);
            scene.add(mesh);
            foamPlanes.push({
                mesh,
                life: 5.2,
                maxLife: 5.2,
                velocity: null,
                isTrail: true,
                baseOpacity: 0.26
            });
        }

        // --- System A: Bow Impact (Splash) ---
        // Spawn rate based on speed
        const splashRate = Math.min(speed * 0.45, 7.5) * PERFORMANCE_PROFILE.particleMultiplier * qualityParticleScale;
        if (Math.random() < splashRate * delta) {
            const material = new THREE.MeshBasicMaterial({
                map: splashTexture,
                transparent: true,
                opacity: 0.76,
                depthWrite: false, // Prevent Z-Fighting
                blending: THREE.NormalBlending,
                side: THREE.DoubleSide
            });
            const mesh = new THREE.Mesh(splashPlaneGeometry, material);
            
            // Position: Bow (Forward)
            // Boat forward is -Z. Bow is approx -9 units.
            const bowOffset = new THREE.Vector3(0, 0, -10.5).applyEuler(boat.rotation);
            mesh.position.copy(boat.position).add(bowOffset);
            
            // Randomize X slightly
            const randX = new THREE.Vector3((Math.random() - 0.5) * 3.0, 0, 0).applyEuler(boat.rotation);
            mesh.position.add(randX);
            
            // Flat on water
            mesh.rotation.x = -Math.PI / 2;
            mesh.rotation.z = Math.random() * Math.PI * 2; // Random rotation
            mesh.position.y = 0.12;
            mesh.scale.setScalar(wakeScale);

            // Velocity for expansion (V-shape)
            // Move OUTWARD from center line
            const right = new THREE.Vector3(1, 0, 0).applyEuler(boat.rotation);
            const sideDir = Math.random() > 0.5 ? 1 : -1;
            const velocity = right.clone().multiplyScalar(sideDir * (1.4 + Math.random() * 1.4));
            
            scene.add(mesh);
            splashPlanes.push({ mesh, life: 0.65, maxLife: 0.65, velocity });
        }

        // --- System B: Kelvin Wake (V-Shape Stern) ---
        // User Request: Two V-shaped expanding trails
        const wakeRate = Math.min(speed * 0.7, 12.0) * PERFORMANCE_PROFILE.particleMultiplier * qualityParticleScale;
        if (Math.random() < wakeRate * delta) {
             // Left and Right Emitters
             [-1, 1].forEach(side => {
                const material = new THREE.MeshBasicMaterial({
                    map: splashTexture, // Fix: Use splash.png
                    transparent: true,
                    opacity: 0.42,
                    depthWrite: false,
                    blending: THREE.NormalBlending,
                    side: THREE.DoubleSide
                });
                const mesh = new THREE.Mesh(wakePlaneGeometry, material);
                
                // Position: Stern Sides (x: -1, 1)
                const sternOffset = new THREE.Vector3(side * 2.2, 0, 8.5).applyEuler(boat.rotation);
                mesh.position.copy(boat.position).add(sternOffset);
                
                mesh.rotation.x = -Math.PI / 2;
                mesh.rotation.z = boat.rotation.z; // Align with boat
                mesh.position.y = 0.08;
                mesh.scale.setScalar(wakeScale);

                // Velocity: Outward and Backward
                // Outward: side * right
                // Backward: We simulate wake staying behind as boat moves forward
                // But user wants "Outward Backward" relative to boat?
                // Let's give them outward velocity + some backward spread
                const right = new THREE.Vector3(1, 0, 0).applyEuler(boat.rotation);
                const backward = new THREE.Vector3(0, 0, 1).applyEuler(boat.rotation); // +Z is backward
                
                const velocity = new THREE.Vector3();
                velocity.addScaledVector(right, side * 2.0);
                velocity.addScaledVector(backward, 1.6);
                
                scene.add(mesh);
                foamPlanes.push({ 
                    mesh, 
                    life: 1.15, 
                    maxLife: 1.15, 
                    velocity: velocity,
                    isKelvin: true 
                });
             });
        }
    }

    // 3. Update & Clean Up Loop
    // Splash (Bow)
    for (let i = splashPlanes.length - 1; i >= 0; i--) {
        const p = splashPlanes[i];
        p.life -= delta;
        
        if (p.life <= 0) {
            scene.remove(p.mesh);
            p.mesh.material.dispose();
            splashPlanes.splice(i, 1);
        } else {
            // Expand / Move
            p.mesh.position.addScaledVector(p.velocity, delta);
            p.mesh.scale.multiplyScalar(1.0 + delta * 2.2);
            
            // Fade
            p.mesh.material.opacity = (p.life / p.maxLife) * 0.76;
        }
    }

    // Foam (Kelvin Wake)
    for (let i = foamPlanes.length - 1; i >= 0; i--) {
        const p = foamPlanes[i];
        p.life -= delta;
        
        if (p.life <= 0) {
            scene.remove(p.mesh);
            p.mesh.material.dispose();
            foamPlanes.splice(i, 1);
        } else {
            if (p.isKelvin) {
                // Kelvin Wake Logic
                p.mesh.position.addScaledVector(p.velocity, delta);
                p.mesh.scale.multiplyScalar(1.0 + delta * 1.25);
            } else if (p.isTrail) {
                // Stern wash: stays put and only widens across the path; the
                // band's length comes from overlapping segments, not growth.
                p.mesh.scale.x *= 1.0 + delta * 0.34;
            } else {
                // Fallback for old particles (if any)
                p.mesh.scale.multiplyScalar(1.0 + delta * 0.2);
            }
            const fade = p.life / p.maxLife;
            if (p.isTrail) {
                // Brief ease-in so segments surface softly instead of popping.
                const fadeIn = Math.min(1, (1 - fade) * 6);
                p.mesh.material.opacity = fadeIn * fade * p.baseOpacity;
            } else {
                p.mesh.material.opacity = fade * (p.isKelvin ? 0.42 : 0.52);
            }
        }
    }
}

function setupEnvironment() {
    // 1. Initialize PMREM Generator (Required for HDRI)
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();

    // 2. Initialize Fog (Default to Day)
    scene.fog = new THREE.FogExp2(0xaaccff, 0.002); 

    // 3. Initialize Water
    const waterGeometry = new THREE.PlaneGeometry(50000, 50000);
    
    // Use loaded texture or fallback
    const normalTex = waterNormalTexture || new THREE.TextureLoader(loadingManager).load(ASSET_URLS.waterNormal);
    // Ensure wrapping for detail
    normalTex.wrapS = normalTex.wrapT = THREE.RepeatWrapping;
    // High Quality Filtering (Anti-Aliasing for Texture)
    normalTex.minFilter = THREE.LinearMipmapLinearFilter;
    normalTex.magFilter = THREE.LinearFilter;
    normalTex.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), PERFORMANCE_PROFILE.textureAnisotropy);
    
    // If not already set by loadTextures (e.g. fallback path)
    if (!waterNormalTexture) normalTex.repeat.set(4, 4);

    water = new Water(
        waterGeometry,
        {
            textureWidth: PERFORMANCE_PROFILE.waterResolution,
            textureHeight: PERFORMANCE_PROFILE.waterResolution,
            waterNormals: normalTex,
            sunDirection: new THREE.Vector3(),
            sunColor: 0xffffff, 
            waterColor: 0x001e0f, // Deep Indigo default
            distortionScale: 3.7, // RESTORED: Wave Undulation
            fog: scene.fog !== undefined,
            alpha: 0.8 
        }
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -0.5; 
    
    // FOAM SHADER INJECTION
    if (water.material) {
        // Define uniform on material so we can update it later
        water.material.uniforms.foamTexture = { value: foamTexture };

        water.material.onBeforeCompile = function (shader) {
            shader.uniforms.foamTexture = water.material.uniforms.foamTexture;
            
            // Ensure vWorldPosition is available
            if (!shader.vertexShader.includes('varying vec3 vWorldPosition;')) {
                shader.vertexShader = 'varying vec3 vWorldPosition;\n' + shader.vertexShader;
                shader.vertexShader = shader.vertexShader.replace(
                    '#include <worldpos_vertex>',
                    `#include <worldpos_vertex>
                    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;`
                );
            }
            
            if (!shader.fragmentShader.includes('varying vec3 vWorldPosition;')) {
                shader.fragmentShader = 'varying vec3 vWorldPosition;\n' + shader.fragmentShader;
            }

            // Inject Foam Logic
            shader.fragmentShader = 'uniform sampler2D foamTexture;\n' + shader.fragmentShader;
            
            const mainColorLogic = 'gl_FragColor = vec4( color, 1.0 ) * mix( refraction, reflection, reflectivity );';
            
            const newLogic = `
                vec4 baseColor = vec4( color, 1.0 ) * mix( refraction, reflection, reflectivity );
                
                // Foam Logic (Advanced)
                // Use surfaceNormal.y (1.0 is flat). Lower means steeper wave.
                // We want foam on steep slopes.
                float slope = 1.0 - surfaceNormal.y;
                float foamMask = smoothstep(0.02, 0.1, slope); // Threshold for foam
                
                // Flowing Foam Texture
                vec2 foamUv = vWorldPosition.xz * 0.05 + time * 0.05; 
                vec4 foamTex = texture2D(foamTexture, foamUv);
                
                float foamIntensity = 0.0; // Global foam disabled per user request
                
                gl_FragColor = mix(baseColor, vec4(0.95, 0.95, 1.0, 1.0), clamp(foamIntensity, 0.0, 0.8));
            `;
            
            shader.fragmentShader = shader.fragmentShader.replace(mainColorLogic, newLogic);
        };
    }

    water.material.transparent = true;
    if (water.material.uniforms.reflectivity) {
        water.material.uniforms.reflectivity.value = 0.6;
    }

    scene.add(water);
    
    // 4. Setup Particles - DISABLED PER USER REQUEST (Remove White Things)
    // setupBoatParticles();

    // 5. Trigger Initial Environment Load
    const savedTheme = localStorage.getItem('theme') || 'dark';
    // Use instant=true to prevent initial "not ready" transition glitch
    return switchEnvironment(savedTheme === 'light' ? 'day' : 'night', true);
}

function switchEnvironment(mode = 'day', instant = false) {
    if (!scene || !renderer) return Promise.resolve();
    console.log(`Switching Environment to: ${mode} (Instant: ${instant})`);
    
    return new Promise((resolve, reject) => {
        envState.isTransitioning = !instant;
        envState.transitionStartTime = performance.now();

        const isDay = mode === 'day';
        
        // 1. Set Target Values
        if (isDay) {
            // DAY SETTINGS
            // Fix: Reduce exposure to prevent "nuclear" whiteout
            envState.targetExposure = 1.0; 
            
            // Fix: Fog color to match HDRI horizon (Light Blue-Grey), Reduced Density
            envState.targetFogColor.setHex(0xcfe4fa); 
            envState.targetFogDensity = 0.0005; 
            
            envState.targetSunColor.setHex(0xffffff);
            envState.targetSunIntensity = 2.0;
            envState.targetSunDirection.set(50, 50, -50);
            
            envState.targetAmbientColor.setHex(0xffffff);
            envState.targetAmbientIntensity = 0.6;
            
            envState.targetWaterColor.setHex(0x006994);
            envState.targetRimIntensity = 0.0; // Day: No Rim Light
            envState.targetHemisphereIntensity = 0.0;
            envState.targetCameraLightIntensity = 1.25;
            envState.targetBoatEmissiveIntensity = 0.02;
            
            // Intensity for Day
            if(scene) scene.environmentIntensity = 1.0;
            
            // Disable Hemisphere Night Light
            if (hemisphereLight) hemisphereLight.intensity = 0;
            
            if (window.moonMesh) window.moonMesh.visible = false;

        } else {
            // NIGHT SETTINGS
            // Fix: High Visibility Night (User Request: Force Visibility)
            envState.targetExposure = 0.82; 
            
            // Fix: Dark Blue-Black Fog
            envState.targetFogColor.setHex(0x08111f); 
            envState.targetFogDensity = 0.0012; 
            
            // Fix: Artificial Moon Light (Directional)
            envState.targetSunColor.setHex(0xccddff); // Cold White
            envState.targetSunIntensity = 4.9;
            envState.targetSunDirection.set(-80, 60, -80); // Matches Artificial Moon Position
            
            // Fix: Strong Ambient Light - Force Visibility
            envState.targetAmbientColor.setHex(0x7a8cab);
            envState.targetAmbientIntensity = 3.45;
            
            envState.targetWaterColor.setHex(0x0d3154); // Lighter Night Water
            
            // Show Artificial Moon Mesh
            if (!window.moonMesh) {
                const moonGeo = new THREE.SphereGeometry(5, 32, 32);
                const moonMat = new THREE.MeshBasicMaterial({ color: 0xffffaa });
                window.moonMesh = new THREE.Mesh(moonGeo, moonMat);
                window.moonMesh.position.set(-80, 60, -80);
                scene.add(window.moonMesh);
            }
            window.moonMesh.visible = true;
            envState.targetRimIntensity = 4.6; 
            envState.targetHemisphereIntensity = 0.68;
            envState.targetCameraLightIntensity = 2.85;
            envState.targetBoatEmissiveIntensity = 0.18;
            
            // Intensity for Night
            if(scene) scene.environmentIntensity = 0.95;

            // Rim Light Config (Color/Position) 
            if (rimLight) {
                rimLight.color.setHex(0xaaccff);
                rimLight.castShadow = false;
                rimLight.position.set(-30, 36, 30);
            }
            
            // Enable Hemisphere Light
            if (hemisphereLight) {
                hemisphereLight.color.setHex(0x7893c7);
                hemisphereLight.groundColor.setHex(0x10243f);
                hemisphereLight.intensity = envState.targetHemisphereIntensity;
            }
        }
        
        // 2. Instant Application (if requested)
        if (instant) {
            renderer.toneMappingExposure = envState.targetExposure;
            
            if (scene.fog) {
                scene.fog.color.copy(envState.targetFogColor);
                scene.fog.density = envState.targetFogDensity;
            }
            
            if (directionalLight) {
                directionalLight.color.copy(envState.targetSunColor);
                directionalLight.intensity = envState.targetSunIntensity;
                directionalLight.position.copy(envState.targetSunDirection);
                // Ensure shadow is enabled for Moon
                directionalLight.castShadow = true; 
            }
            
            if (ambientLight) {
                ambientLight.color.copy(envState.targetAmbientColor);
                ambientLight.intensity = envState.targetAmbientIntensity;
            }
            
            if (rimLight) {
                rimLight.intensity = envState.targetRimIntensity;
                // Shadow state
                if (isDay) {
                    rimLight.castShadow = false;
                } else {
                    rimLight.castShadow = false;
                }
            }

            if (hemisphereLight) {
                hemisphereLight.intensity = envState.targetHemisphereIntensity;
            }

            if (cameraLight) {
                cameraLight.intensity = envState.targetCameraLightIntensity;
            }
            
            if (water && water.material) {
                // Fix: Water sunColor must be dark at night (0x111111), grey at day (0x888888)
                const targetWaterSun = isDay ? new THREE.Color(0x888888) : new THREE.Color(0x111111);
                water.material.uniforms.sunColor.value.copy(targetWaterSun);
                water.material.uniforms.waterColor.value.copy(envState.targetWaterColor);
                
                // Fix: Wave Details (Night Distortion 6.0, Day 3.7)
                water.material.uniforms.size.value = 10.0;
                water.material.uniforms.distortionScale.value = isDay ? 3.7 : 6.0;

                if (directionalLight) {
                    water.material.uniforms.sunDirection.value.copy(directionalLight.position).normalize();
                }
            }
        }
        
        // 3. Update Boat Material for Environment Reflection
        if (boat) {
            boat.traverse((child) => {
                if (child.isMesh && child.material) {
                    const materials = Array.isArray(child.material) ? child.material : [child.material];
                    materials.forEach((material) => {
                        const targetEnvIntensity = isDay ? 1.0 : 1.22; 
                        material.envMapIntensity = targetEnvIntensity;
                        if ('emissive' in material) {
                            material.emissive.setHex(isDay ? 0x000000 : 0x1b3558);
                        }
                        if ('emissiveIntensity' in material) {
                            material.emissiveIntensity = envState.targetBoatEmissiveIntensity;
                        }
                    });
                }
            });
        }
    
        // 4. Switch HDRI Background
        const hdrPath = isDay ? ASSET_URLS.hdrDay : ASSET_URLS.hdrNight;
    console.log(`[Environment] Switching to ${mode}, loading: ${hdrPath}`);
    updateLoadingStatus(I18N[CONFIG.currentLang].loading_sky);
    
    if (cachedEnvMaps[mode]) {
        // Use Cached
        console.log(`[Environment] Using cached HDRI for ${mode}`);
        scene.environment = cachedEnvMaps[mode];
        scene.background = cachedEnvMaps[mode];
        resolve(cachedEnvMaps[mode]);
    } else {
        // Load New
        new RGBELoader(loadingManager)
            //.setPath('assets/') // Using full relative path in load() for safety
            .load(hdrPath, function (texture) {
                if (!texture || !texture.image) {
                    console.warn(`[Environment] Invalid HDR payload for ${hdrPath}, using fallback lighting.`);
                    if (!isDay) {
                        scene.background = new THREE.Color(0x050b14);
                        scene.environment = null;
                    }
                    resolve(null);
                    return;
                }
                console.log(`[Environment] Success loading ${hdrPath}`);
                const envMap = pmremGenerator.fromEquirectangular(texture).texture;
                cachedEnvMaps[mode] = envMap;
                
                scene.environment = envMap;
                scene.background = envMap;
                texture.dispose();
                resolve(envMap);
            }, undefined, function (err) {
                console.error(`[Environment] FAILED loading ${hdrPath}`, err);
                
                // Fix: Fallback to Black Background if HDR fails (Night)
                if (!isDay) {
                    scene.background = new THREE.Color(0x050b14);
                    scene.environment = null; // Or keep previous?
                }
                
                resolve(null); // Resolve anyway to avoid hanging
            });
    }
    });
}

function createWaterNormalMap() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');

    const width = canvas.width;
    const height = canvas.height;
    const imgData = context.createImageData(width, height);
    const data = imgData.data;

    // Multi-frequency noise for realistic waves
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = (y * width + x) * 4;

            // Simple noise generation (since we don't have SimplexNoise lib imported)
            // We use overlapping sine waves
            let nx = 0;
            let ny = 0;
            let nz = 1;

            // Wave layer 1
            nx += Math.sin(x * 0.05) * 0.5;
            ny += Math.cos(y * 0.05) * 0.5;
            
            // Wave layer 2 (High freq)
            nx += Math.sin(x * 0.1 + y * 0.05) * 0.2;
            ny += Math.cos(y * 0.1 - x * 0.05) * 0.2;

            // Normalize
            const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
            nx /= len;
            ny /= len;
            nz /= len;

            // Map to 0-255 (RGB)
            data[index] = (nx + 1) * 127.5;     // R
            data[index + 1] = (ny + 1) * 127.5; // G
            data[index + 2] = (nz + 1) * 127.5; // B
            data[index + 3] = 255;              // Alpha
        }
    }

    context.putImageData(imgData, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    return texture;
}

function createShadowTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256; // Elongated for boat shape
    const context = canvas.getContext('2d');
    
    // Radial Gradient (simulating hull shadow)
    const gradient = context.createRadialGradient(
        canvas.width / 2, canvas.height / 2, 0,
        canvas.width / 2, canvas.height / 2, canvas.width / 2
    );
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.8)'); // Dark center
    gradient.addColorStop(0.6, 'rgba(0, 0, 0, 0.4)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)'); // Transparent edge
    
    context.fillStyle = gradient;
    context.fillRect(0, 0, canvas.width, canvas.height);
    
    const texture = new THREE.CanvasTexture(canvas);
    return texture;
}


function createFloatingIslands() {
    const geometry = new THREE.DodecahedronGeometry(5);
    const material = new THREE.MeshStandardMaterial({ color: 0xffd700, roughness: 0.8 });
    for (let i = 0; i < 20; i++) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.x = Math.random() * 800 - 400;
        mesh.position.y = Math.random() * 10 - 2;
        mesh.position.z = Math.random() * 1000 - 500;
        mesh.scale.setScalar(Math.random() * 2 + 1);
        scene.add(mesh);
        islands.push(mesh);
    }
}

function createBalloons() {
    const geometry = new THREE.SphereGeometry(3, 32, 32);
    for (let i = 0; i < 10; i++) {
        const material = new THREE.MeshStandardMaterial({ 
            color: Math.random() * 0xffffff, 
            roughness: 0.3,
            metalness: 0.1
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.x = Math.random() * 600 - 300;
        mesh.position.y = 30 + Math.random() * 50;
        mesh.position.z = Math.random() * 1000 - 500;
        const lineGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(0, -20, 0)
        ]);
        const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff });
        const line = new THREE.Line(lineGeo, lineMat);
        mesh.add(line);
        scene.add(mesh);
        balloons.push(mesh);
    }
}

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    applyRenderScale();
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (isCompactViewport()) {
        composer = null;
    } else if (!composer && scene && camera && renderer) {
        setupPostProcessing();
    }
    if (composer) composer.setSize(window.innerWidth, window.innerHeight);
}

function setChipState(element, label, tone = 'neutral') {
    if (!element) return;
    element.className = 'status-chip';
    if (tone !== 'neutral') element.classList.add(tone);
    element.textContent = label;
}

function updateModeSelectionHelper(title, detail) {
    const titleEl = document.getElementById('mode-selection-helper-title');
    const detailEl = document.getElementById('mode-selection-helper-detail');
    if (titleEl) titleEl.textContent = title;
    if (detailEl) detailEl.textContent = detail;
}

// Turns a status line into what the HUD shows. The link program (eeg_bridge.py)
// and the connection code report in English; this is the one place that puts
// those lines into the player's language, in plain words. Lines that are
// already written in the player's language pass straight through.
function compactStatusMessage(message = '') {
    const text = String(message || '').trim();
    const lower = text.toLowerCase();
    if (!text) return '';
    if (lower.includes('operation not permitted') || lower.includes('port access denied')) {
        return langText('電腦唔俾開啟頭帶嘅連接埠', 'This computer refused access to the headband port');
    }
    if (lower.includes('grant bluetooth/serial access')) return langText('請允許使用藍牙或者連接埠', 'Please allow Bluetooth or serial access');
    if (lower.includes('live mindwave data received')) {
        const numbers = text.match(/\d+/g) || [];
        return langText(
            `收緊數據：訊號 ${numbers[0] || '--'}%，專注分數 ${numbers[1] || '--'}`,
            `Receiving data: signal ${numbers[0] || '--'}%, focus score ${numbers[1] || '--'}`
        );
    }
    if (lower.includes('signal timed out')) {
        return langText('訊號斷咗。頭帶返嚟之後會自動重新配對。', 'The signal dropped. Pairing resumes by itself when the headband is back.');
    }
    if (lower.includes('headset is not answering')) {
        return langText('頭帶冇回應。請將頭帶熄咗再開返。', 'The headband is not answering. Switch it off and on again.');
    }
    if (lower.includes('trying the next port')) return langText('呢個連接埠冇數據，試緊下一個', 'No data on this port. Trying the next one');
    if (lower.includes('mindwave not found')) {
        return langText('搵唔到頭帶。請先喺藍牙設定配對。', 'Headband not found. Pair it in Bluetooth settings first.');
    }
    if (lower.includes('serial connection error')) return langText('頭帶連線出錯，會再試', 'Headband connection error. Trying again');
    if (lower.includes('trying mindwave serial port')) return langText('試緊連接頭帶', 'Trying to reach the headband');
    if (lower.includes('searching')) return langText('搵緊已經配對嘅頭帶', 'Looking for your paired headband');
    if (lower.includes('opening paired mindwave serial port') || lower.includes('opening your paired mindwave')) {
        return langText('開啟緊頭帶連線', 'Opening the headband connection');
    }
    if (lower.includes('mindwave serial connected')) return langText('頭帶已經連接', 'Headband connected');
    if (lower.includes('no eeg data yet')) return langText('未收到頭帶數據。請檢查電源同感應器。', 'No headband data yet. Check its power and the sensor.');
    if (lower.includes('waiting for user to choose eeg equipment')) return langText('頭帶待命中', 'Headband on standby');
    if (lower.includes('bridge connected')) return langText('連接程式準備好', 'Link program ready');
    if (lower.includes('unable to reach the local eeg bridge')) return langText('連唔到頭帶連接程式', 'Cannot reach the headband link program');
    if (lower.includes('choose a mode to begin')) return langText('請先揀一個模式。', 'Choose a mode to begin.');
    if (lower.includes('manual focus slider')) return langText('手動滑桿開咗，呢個唔係真實數據。', 'The manual slider is on. This is not real data.');
    // Anything else in English is a link-program line we have no wording for.
    // Chinese readers get a pointer to that window instead of raw English.
    if (CONFIG.currentLang === 'hk' && !/[\u3400-\u9fff]/.test(text)) {
        return '頭帶連接程式有新訊息，請睇下佢個視窗。';
    }
    return text;
}

function setEEGConnectionState(state, detail = '') {
    eegConnectionState = state;
    if (detail) eegStatusDetail = compactStatusMessage(detail);
    updateModeStatusUI();
    if (typeof updateSimulationHint === 'function') updateSimulationHint();
}

function updateModeStatusUI() {
    const modeBadge = document.getElementById('mode-badge');
    const deviceBadge = document.getElementById('device-badge');
    const titleEl = document.getElementById('mode-status-title');
    const detailEl = document.getElementById('mode-status-detail');
    if (!modeBadge || !deviceBadge || !titleEl || !detailEl) return;

    if (selectedInputMode === 'simulation') {
        // Wording only: the built-in curve is "demo mode", the webcam is
        // "camera mode". The behaviour behind both is unchanged.
        const usingCamera = CONFIG.focusSource === 'camera-ready';
        setChipState(modeBadge, I18N[CONFIG.currentLang][usingCamera ? 'mode_simulation' : 'mode_demo'], 'warning');
        setChipState(deviceBadge, I18N[CONFIG.currentLang][usingCamera ? 'device_virtual' : 'device_demo'], 'warning');
        titleEl.textContent = I18N[CONFIG.currentLang][usingCamera ? 'mode_simulation_title' : 'mode_demo_title'];
        detailEl.textContent = CONFIG.focusSource === 'camera-ready'
            ? langText('相機準備好，而家即時睇緊你嘅專注狀態。', 'Camera ready. It is watching your focus right now.')
            : langText('示範模式：用緊內置曲線。', 'Demo mode: using the built-in curve.');
        return;
    }

    if (selectedInputMode === 'eeg') {
        setChipState(modeBadge, I18N[CONFIG.currentLang].mode_real, 'info');
        const map = {
            idle: [I18N[CONFIG.currentLang].state_ready, 'info', I18N[CONFIG.currentLang].mode_real_standby, eegStatusDetail || I18N[CONFIG.currentLang].mode_real_standby],
            searching: [I18N[CONFIG.currentLang].state_searching, 'info', I18N[CONFIG.currentLang].mode_searching_device, eegStatusDetail || langText('搵緊已經配對嘅頭帶', 'Looking for your paired headband')],
            connected: [I18N[CONFIG.currentLang].state_connected, 'info', I18N[CONFIG.currentLang].mode_bridge_connected, eegStatusDetail || I18N[CONFIG.currentLang].waiting_live_data],
            streaming: [I18N[CONFIG.currentLang].state_streaming, 'success', I18N[CONFIG.currentLang].mode_live_active, eegStatusDetail || I18N[CONFIG.currentLang].signal_flowing],
            warning: [I18N[CONFIG.currentLang].state_warning, 'warning', I18N[CONFIG.currentLang].mode_signal_pending, eegStatusDetail || I18N[CONFIG.currentLang].adjust_sensor],
            error: [I18N[CONFIG.currentLang].state_blocked, 'error', I18N[CONFIG.currentLang].mode_blocked, eegStatusDetail || I18N[CONFIG.currentLang].permissions_check],
            simulation: [I18N[CONFIG.currentLang].state_virtual, 'warning', I18N[CONFIG.currentLang].mode_simulation_title, eegStatusDetail || I18N[CONFIG.currentLang].mode_simulation_detail]
        };
        const [deviceLabel, tone, title, detail] = map[eegConnectionState] || map.idle;
        setChipState(deviceBadge, deviceLabel, tone);
        titleEl.textContent = title;
        detailEl.textContent = compactStatusMessage(detail);
        return;
    }

    setChipState(modeBadge, I18N[CONFIG.currentLang].mode_idle, 'neutral');
    setChipState(deviceBadge, I18N[CONFIG.currentLang].device_waiting, 'neutral');
    titleEl.textContent = I18N[CONFIG.currentLang].choose_mode;
    detailEl.textContent = I18N[CONFIG.currentLang].mode_real_or_sim;
}

function createFallbackBoat() {
    const group = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xced7e2, roughness: 0.58, metalness: 0.18 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.42, metalness: 0.32 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.08 });

    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(1.2, 4.8, 8, 16), hullMat);
    hull.rotation.z = Math.PI / 2;
    hull.scale.set(1.45, 0.7, 0.92);
    hull.position.y = 0.7;
    group.add(hull);

    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.26, 1.85), accentMat);
    deck.position.set(0, 1.18, 0);
    group.add(deck);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.95, 1.3), trimMat);
    cabin.position.set(-0.15, 1.76, 0);
    group.add(cabin);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 10), trimMat);
    mast.position.set(0.65, 2.05, 0);
    group.add(mast);

    const sail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.45, 1.1), new THREE.MeshStandardMaterial({ color: 0xe0f2fe, roughness: 0.9, metalness: 0.02 }));
    sail.position.set(0.78, 2.1, 0.34);
    sail.rotation.z = -0.12;
    group.add(sail);

    group.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = PERFORMANCE_PROFILE.enableShadows;
            child.receiveShadow = PERFORMANCE_PROFILE.enableShadows;
        }
    });

    return group;
}

// OLD ANIMATE FUNCTION REMOVED - REPLACED BY gameLoop in PrecisionLoop
/*
function animate() {
    requestAnimationFrame(animate);
    
    const time = clock.getElapsedTime();
    const delta = clock.getDelta();
    // ... logic moved to updateGameLogic ...
    renderer.render(scene, camera);
}
*/



    I18N.hk.eeg_simulation_hint = "而家用相機睇專注，唔係腦電波數據";
    I18N.en.eeg_simulation_hint = "Camera mode: focus comes from the webcam, not brainwaves";
    I18N.hk.disconnect_eeg = "中斷連接";
    I18N.en.disconnect_eeg = "Disconnect";
    
    // --- EEG Connection (Python Bridge via WebSocket) ---
    let bridgeSocket = null;
    let bridgeConnected = false;

    function normalizeBridgeHost(value = '') {
        return String(value || '')
            .trim()
            .replace(/^wss?:\/\//i, '')
            .replace(/\/.*$/, '')
            .replace(/:\d+$/, '');
    }

    function normalizeBridgeUrl(value = '') {
        const raw = String(value || '').trim();
        if (!raw) return '';
        return /^wss?:\/\//i.test(raw) ? raw : `ws://${raw}`;
    }

    const bridgeParams = new URLSearchParams(window.location.search);
    const queryBridgeHost = normalizeBridgeHost(bridgeParams.get('bridgeHost') || '');
    const queryBridgeUrl = normalizeBridgeUrl(bridgeParams.get('bridgeUrl') || '');
    const storedBridgeHost = normalizeBridgeHost(localStorage.getItem('eeg_bridge_host') || '');
    const storedBridgeUrl = normalizeBridgeUrl(localStorage.getItem('eeg_bridge_url') || '');
    const explicitBridgeHost = normalizeBridgeHost(window.__EEG_BRIDGE_HOST__ || queryBridgeHost || storedBridgeHost);
    const explicitBridgeUrl = normalizeBridgeUrl(window.__EEG_BRIDGE_URL__ || queryBridgeUrl || storedBridgeUrl);

    if (queryBridgeHost) localStorage.setItem('eeg_bridge_host', queryBridgeHost);
    if (queryBridgeUrl) localStorage.setItem('eeg_bridge_url', queryBridgeUrl);

    const bridgeHosts = Array.from(new Set([
        explicitBridgeHost,
        '127.0.0.1',
        'localhost',
        window.location.hostname || ''
    ].filter(Boolean)));
    const bridgeUrls = explicitBridgeUrl
        ? [explicitBridgeUrl]
        : bridgeHosts.flatMap((host) => [
            `ws://${host}:8765`,
            `ws://${host}:8766`
        ]);
    let bridgeUrlIndex = 0;

    function connectBridge() {
        if (bridgeConnected && bridgeSocket) {
            return Promise.resolve(true);
        }

        updateConnectBtn("Connecting EEG Bridge...", true, false);
        const url = bridgeUrls[bridgeUrlIndex % bridgeUrls.length];
        bridgeUrlIndex++;

        return new Promise((resolve) => {
            let settled = false;
            const settle = (ok) => {
                if (settled) return;
                settled = true;
                resolve(ok);
            };

            try {
                bridgeSocket = new WebSocket(url);
            } catch (e) {
                console.error("Bridge WebSocket Construction Error", e);
                updateConnectBtn("Bridge Unavailable", false, false);
                settle(false);
                return;
            }

            bridgeSocket.onopen = () => {
                if (bridgeReconnectTimeoutId) {
                    clearTimeout(bridgeReconnectTimeoutId);
                    bridgeReconnectTimeoutId = null;
                }
                suppressBridgeAutoReconnect = false;
                bridgeReconnectAttempts = 0;
                bridgeConnected = true;
                isConnected = true;
                setEEGConnectionState('searching', 'Bridge connected. Opening your paired MindWave serial device...');
                try {
                    bridgeSocket.send(JSON.stringify({ action: "start_eeg" }));
                } catch (e) {
                    console.error("Failed to request EEG start", e);
                }
                updateConnectBtn("Bridge Connected", false, true);
                startConnectionWatchdog();
                settle(true);
            };

            bridgeSocket.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data);
                    if (msg.type === "sense") {
                        if (!eegModeActive || selectedInputMode !== 'eeg') return;
                        lastEEGDataTime = Date.now();

                        const attention = Number(msg.attention || 0);
                        const meditation = Number(msg.meditation || 0);
                        const signal = Number(msg.signal_quality ?? 0);
                        // Two separate questions, which must not share a gate:
                        //   linkAlive       - is the headset talking to us at all?
                        //                     (decides "connected", so a sensor
                        //                     that has not settled yet still lets
                        //                     the user into EEG mode)
                        //   hasUsableSignal - is the reading worth scoring?
                        //                     (decides whether the clock runs)
                        const linkAlive = attention >= 0 && attention <= 100;
                        // eSense is documented as 1-100; 0 is the "could not be
                        // calculated" sentinel, which the headset emits while it
                        // is still building a baseline or when the ear-clip
                        // reference is not making contact. Scoring it as a real
                        // 0 kept the clock running and banked the whole warm-up
                        // as distraction.
                        const hasAttentionReading = attention > 0;
                        const hasUsableSignal = linkAlive && signal >= EEG_MIN_USABLE_SIGNAL && hasAttentionReading;

                        latestEEG = { attention, meditation, signal };
                        // Experiment mode only: remember the raw bands that came
                        // with this reading (null from an older bridge).
                        latestBands = msg.bands && typeof msg.bands === 'object' ? msg.bands : null;
                        eegPacketSeq += 1;
                        labPacketLog.push({ t: performance.now(), score: attention, signal, bands: latestBands });
                        if (labPacketLog.length > LAB_PACKET_LOG_LIMIT) labPacketLog.splice(0, labPacketLog.length - LAB_PACKET_LOG_LIMIT);
                        renderSignalChip();
                        renderEegDualAxis();

                        if (linkAlive) {
                            isHeadsetConnected = true;
                            hasLiveEEGData = true;
                            bridgeReconnectAttempts = 0;
                        }

                        if (hasUsableSignal) {
                            lastValidEEGDataTime = Date.now();
                            smoothedAttention = smoothedAttention === null
                                ? attention
                                : smoothedAttention + EEG_SMOOTHING * (attention - smoothedAttention);
                            updateFocusFromEEG(smoothedAttention);
                            setEEGConnectionState('streaming', `Live MindWave data received. Signal ${signal.toFixed(0)}%, attention ${attention}, meditation ${meditation}.`);
                            updateConnectBtn(`EEG Ready (${signal}%)`, false, true);
                        } else {
                            smoothedAttention = null;
                            updateFocusFromEEG(0);
                            // Good contact but no eSense yet is a different
                            // problem from bad contact, and needs different
                            // advice: wait vs adjust the headset.
                            if (linkAlive && signal >= EEG_MIN_USABLE_SIGNAL) {
                                setEEGConnectionState('warning', langText(
                                    `訊號 ${Math.round(signal)}%，但頭帶未計到專注分數。保持唔好郁幾秒，計時暫停緊。如果一直係 0，請睇下耳夾有冇夾實耳珠。`,
                                    `Signal ${Math.round(signal)}%, but the headband has no focus score yet. Hold still for a few seconds. The timer is paused. If it stays at 0, check that the ear clip grips your earlobe.`
                                ));
                                updateConnectBtn(`Waiting for reading (${Math.round(signal)}%)`, false, true);
                            } else {
                                setEEGConnectionState('warning', langText(
                                    `訊號太弱（${Math.round(signal)}%），計時暫停。請調整額頭感應器同耳夾。`,
                                    `The signal is too weak (${Math.round(signal)}%), so the timer is paused. Adjust the forehead sensor and the ear clip.`
                                ));
                                updateConnectBtn(`Poor Signal (${Math.round(signal)}%)`, false, true);
                            }
                        }

                        // The raw channels now live in the HUD's dual-axis rows
                        // (labelled, with live numbers) and the signal chip, so
                        // the old green corner overlay is gone.
                    } else if (msg.type === "status") {
                        console.log("[Bridge Status]", msg.message);
                        const statusText = String(msg.message || "");
                        const statusLower = statusText.toLowerCase();
                        if (
                            statusLower.includes("failed") ||
                            statusLower.includes("error") ||
                            statusLower.includes("missing") ||
                            statusLower.includes("not permitted")
                        ) {
                            setEEGConnectionState('error', statusText);
                            updateConnectBtn(msg.message, false, false);
                        } else if (statusLower.includes("searching") || statusLower.includes("opening")) {
                            setEEGConnectionState('searching', statusText);
                            updateConnectBtn(msg.message, true, false);
                        } else if (statusLower.includes("no eeg data")) {
                            setEEGConnectionState('warning', statusText);
                            updateConnectBtn(msg.message, true, false);
                        } else if (statusLower.includes("successfully") || statusLower.includes("connected")) {
                            setEEGConnectionState('connected', statusText);
                            updateConnectBtn("EEG Connected", false, true);
                        } else {
                            setEEGConnectionState('idle', statusText);
                            updateConnectBtn(msg.message, true, false);
                        }
                    }
                } catch (e) {
                    console.error("Bridge Message Error", e);
                }
            };

            bridgeSocket.onclose = () => {
                bridgeConnected = false;
                isConnected = false;
                isHeadsetConnected = false;
                hasLiveEEGData = false;
                resetFocusTelemetry(selectedInputMode === 'eeg');
                removeDebugOverlay();
                if (selectedInputMode === 'eeg' && !suppressBridgeAutoReconnect) {
                    setEEGConnectionState('searching', langText('頭帶連接程式斷咗，系統會不斷嘗試重新連接。', 'The headband link program dropped. We keep trying to reconnect.'));
                    scheduleBridgeReconnect();
                }
                updateConnectBtn("Connect EEG", false, false);
                stopConnectionWatchdog();
                settle(false);
            };

            bridgeSocket.onerror = (e) => {
                console.error("Bridge WebSocket Error", e);
                if (selectedInputMode === 'eeg' && eegModeActive) {
                    setEEGConnectionState('searching', langText('連接唔到頭帶連接程式，準備再試。', 'Could not connect to the headband link program. Trying again.'));
                    scheduleBridgeReconnect();
                }
                updateConnectBtn("Bridge Connection Failed", false, false);
                settle(false);
            };
        });
    }

    // Exponential backoff (1s → 2s → 4s → 8s, capped at 10s) and NEVER stops
    // while EEG mode is active: after MAX attempts it keeps retrying at the
    // cap and just surfaces a "check the bridge window" hint, so a booth
    // helper restarting the Python bridge is picked up automatically.
    function scheduleBridgeReconnect() {
        if (!eegModeActive || selectedInputMode !== 'eeg') return;
        if (bridgeConnected) return;
        if (bridgeReconnectTimeoutId) return;

        const delayMs = Math.min(10000, 1000 * Math.pow(2, Math.min(bridgeReconnectAttempts, 3)));
        if (bridgeReconnectAttempts === MAX_BRIDGE_RECONNECT_ATTEMPTS) {
            setEEGConnectionState('warning', langText('重新連接咗好多次都未得。請睇下連接程式個視窗仲行緊未，同埋頭帶有冇電。系統會繼續自動再試。', 'Still not connected after many tries. Check that the link program window is running and that the headband has power. We keep trying automatically.'));
        }

        bridgeReconnectAttempts += 1;
        bridgeReconnectTimeoutId = setTimeout(async () => {
            bridgeReconnectTimeoutId = null;
            if (!eegModeActive || selectedInputMode !== 'eeg' || bridgeConnected) return;
            try {
                await connectBridge();
            } catch (error) {
                console.warn('Bridge reconnect attempt failed:', error);
            }
        }, delayMs);
    }

    function waitForLiveEEG(timeoutMs = LIVE_EEG_WAIT_TIMEOUT_MS) {
        return new Promise((resolve) => {
            const startedAt = Date.now();
            const timer = setInterval(() => {
                if (!eegModeActive || selectedInputMode !== 'eeg') {
                    clearInterval(timer);
                    resolve({ ok: false, reason: 'cancelled' });
                    return;
                }

                if (hasLiveEEGData && isHeadsetConnected) {
                    clearInterval(timer);
                    resolve({ ok: true, reason: 'live' });
                    return;
                }

                if (Date.now() - startedAt >= timeoutMs) {
                    clearInterval(timer);
                    resolve({ ok: false, reason: bridgeConnected ? 'no-live-data' : 'bridge-unavailable' });
                }
            }, 250);
        });
    }

    function disconnectBridge(userInitiated = true) {
        if (bridgeReconnectTimeoutId) {
            clearTimeout(bridgeReconnectTimeoutId);
            bridgeReconnectTimeoutId = null;
        }
        // Only an explicit "disconnect" retires this machine as the EEG
        // station. Merely walking back to Home must not, or the next visitor
        // gets the headset dialog again on a booth laptop that is still wired
        // up and streaming.
        if (userInitiated) clearEegStation();
        suppressBridgeAutoReconnect = true;
        bridgeReconnectAttempts = 0;
        if (bridgeSocket) {
            try {
                bridgeSocket.send(JSON.stringify({ action: "stop_eeg" }));
            } catch (e) {
                console.warn("Failed to request EEG stop", e);
            }
            bridgeSocket.close();
        }
        bridgeConnected = false;
        isConnected = false;
        isHeadsetConnected = false;
        hasLiveEEGData = false;
        resetFocusTelemetry(selectedInputMode === 'eeg');
        removeDebugOverlay();
        if (selectedInputMode === 'eeg') {
            setEEGConnectionState('idle', langText('已經停用腦電波頭帶。想再用，請重新揀腦電波頭帶。', 'The brainwave headband is switched off here. Choose it again when you want to reconnect.'));
        }
        updateConnectBtn("Connect EEG", false, false);
        stopConnectionWatchdog();
    }

    async function connectBLE() {
        eegModeActive = true;
        removeDebugOverlay();
        return connectBridge();
    }

    function disconnectBLE() {
        disconnectBridge();
    }

    function removeDebugOverlay() {
        const overlay = document.getElementById('eeg-debug-overlay');
        if (overlay) overlay.remove();
    }

    function leaveEEGMode(resetSimulation = true) {
        eegModeActive = false;
        removeDebugOverlay();
        // On the booth's EEG station, leaving a session (Results -> Home) keeps
        // the bridge socket open in standby: the headset stays paired and
        // streaming, incoming frames are simply ignored while eegModeActive is
        // false, and the next visitor resumes instantly instead of anyone
        // having to restart eeg_bridge.py.
        if ((isConnected || bridgeConnected) && !isEegStation()) {
            disconnectBridge(false);
        }
        if (resetSimulation) {
            isSimulationMode = false;
            if (typeof focusInterval !== 'undefined' && focusInterval) {
                clearInterval(focusInterval);
            }
        }
        resetFocusTelemetry(resetSimulation);
        eegConnectionState = 'idle';
        eegStatusDetail = 'Choose a mode to begin.';
        selectedInputMode = resetSimulation ? 'idle' : selectedInputMode;
        const panel = document.getElementById('manual-debug-panel');
        if (panel) panel.style.display = 'none';
        if (resetSimulation) {
            updateModeSelectionHelper(
                'Choose Your Input Mode',
                'Real EEG will search your paired MindWave only after you confirm. Camera Mode reads focus from your webcam, on-device.'
            );
        }
        updateSimulationHint();
        updateModeStatusUI();
    }

    function startConnectionWatchdog() {
        if (connectionWatchdogInterval) clearInterval(connectionWatchdogInterval);
        lastEEGDataTime = Date.now();
        
        connectionWatchdogInterval = setInterval(() => {
            if (!eegModeActive || selectedInputMode !== 'eeg') return;

            if (!bridgeConnected) {
                scheduleBridgeReconnect();
                return;
            }
            
            const now = Date.now();
            if (isHeadsetConnected && now - lastEEGDataTime > 5000) {
                console.warn("EEG Data Timeout (>5s). Signal Lost.");
                hasLiveEEGData = false;
                isHeadsetConnected = false;
                resetFocusTelemetry(selectedInputMode === 'eeg');
                setEEGConnectionState('searching', 'Signal timed out. Re-pairing will continue automatically once the headset comes back.');
                updateConnectBtn("Reconnecting EEG...", true, false);
            }
        }, 1000);
    }

    function stopConnectionWatchdog() {
        if (connectionWatchdogInterval) clearInterval(connectionWatchdogInterval);
    }

    // Expose for HTML onclick and Testing
    window.connectBridge = connectBridge;
    window.disconnectBridge = disconnectBridge;
    window.connectBLE = connectBLE;
    window.disconnectBLE = disconnectBLE;
    window.enableManualMode = enableManualMode;
    window.enterSimulationMode = enterSimulationMode;
    window.updateFocusFromEEG = updateFocusFromEEG;
    window.showDeviceModal = showDeviceModal;
    window.hideDeviceModal = hideDeviceModal;
    window.leaveEEGMode = leaveEEGMode;

    function updateFocusFromEEG(val) {
        if (val >= 0 && val <= 100) {
            focusLevel = val;
            renderFocusTelemetry(CONFIG.isPaused ? 0 : getEffectiveFocusLevel());
            
            updateSpeedVisuals();
        }
    }

    function updateConnectBtn(text, isLoading = false, isSuccess = false) {
        const btn = document.getElementById('btn-connect-eeg');
        if (!btn) return;
        
        if (btn.dataset.lastText === text && btn.dataset.lastLoading === String(isLoading) && btn.dataset.lastSuccess === String(isSuccess)) {
            return;
        }
        btn.dataset.lastText = text;
        btn.dataset.lastLoading = String(isLoading);
        btn.dataset.lastSuccess = String(isSuccess);

        btn.innerHTML = `<span>${isSuccess ? '🔗' : '🌐'}</span> ${text}`;
        
        btn.classList.remove('connected', 'signal-poor', 'loading');
        
        if (isLoading) {
            btn.disabled = true;
            btn.classList.add('loading');
            btn.onclick = null;
        } else {
            btn.disabled = false;
            if (isSuccess) {
                 if (text.includes("Weak") || text.includes("Poor") || text.includes("Lost") || text.includes("Failed") || text.includes("Error") || text.includes("missing")) {
                     btn.classList.add('signal-poor');
                 } else {
                     btn.classList.add('connected');
                 }
                btn.onclick = () => disconnectBridge();
            } else {
                btn.onclick = () => connectBridge();
            }
        }
    }
    
    function enableManualMode() {
        hideDeviceModal();
        selectedInputMode = 'simulation';
        isSimulationMode = true; 
        isConnected = false; 
        setEEGConnectionState('simulation', 'Manual focus slider is active. This is not real EEG data.');
        updateConnectBtn("Manual Mode", false, true); 
        
        const panel = document.getElementById('manual-debug-panel');
        if (panel) {
            panel.style.display = 'block';
            const slider = document.getElementById('manual-attention');
            const valDisplay = document.getElementById('manual-attention-val');
            updateFocusFromEEG(parseInt(slider.value));
            slider.oninput = (e) => {
                const val = parseInt(e.target.value);
                valDisplay.textContent = val;
                updateFocusFromEEG(val);
            };
        }
        updateSimulationHint();
    }

    function enterSimulationMode() {
        hideDeviceModal();
        removeDebugOverlay();
        selectedInputMode = 'simulation';
        eegModeActive = false;
        isSimulationMode = true;
        isConnected = false;
        if (focusInterval) clearInterval(focusInterval);
        resetFocusTelemetry(false);
        setEEGConnectionState(
            'simulation',
            CONFIG.focusSource === 'camera-ready'
                ? langText('相機準備好，而家用鏡頭睇你嘅專注。', 'Camera ready. Watching your focus through the lens.')
                : langText('示範模式：用緊內置曲線。', 'Demo mode: using the built-in curve.')
        );
        updateConnectBtn("Camera Mode", false, true);
        startFocusSimulation();
        updateSimulationHint();
    }
    
    function updateSimulationHint() {
        const hintEl = document.getElementById('simulation-hint-eeg');
        if(hintEl) {
            hintEl.classList.remove('pairing', 'simulation', 'live');
            if (selectedInputMode === 'simulation') {
                hintEl.textContent = CONFIG.focusSource === 'camera-ready'
                    ? langText('相機開緊 · 睇緊專注', 'Camera on · watching focus')
                    : langText('示範模式 · 內置曲線', 'Demo mode · built-in curve');
                hintEl.style.display = 'block';
                hintEl.style.color = '#fde047';
                hintEl.classList.add('simulation');
            } else if (selectedInputMode === 'eeg' && hasLiveEEGData) {
                hintEl.textContent = langText('收緊頭帶嘅即時訊號', 'Live signal from the headband');
                hintEl.style.display = 'block';
                hintEl.style.color = '#86efac';
                hintEl.classList.add('live');
            } else if (selectedInputMode === 'eeg') {
                hintEl.textContent = langText('配對緊，繼續搵頭帶…', 'Pairing. Still looking for the headband…');
                hintEl.style.display = 'block';
                hintEl.style.color = '#93c5fd';
                hintEl.classList.add('pairing');
            } else {
                hintEl.style.display = 'none';
            }
        }
    }

    function hideDeviceModal() {
        const modal = document.getElementById('device-modal');
        if (modal) modal.style.display = 'none';
    }

    function showDeviceModal() {
        const modal = document.getElementById('device-modal');
        if (modal) modal.style.display = 'flex';
    }

// --- Audio & Landing Page Logic ---
function initAudio() {
    // Resume audio context on user interaction
    document.body.addEventListener('click', () => {
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume();
        }
    }, { once: true });
}

function playTone(freq, type, duration) {
    if (!audioCtx) return;
    if (sfxVolumePct <= 0) return; // muted
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.1 * (sfxVolumePct / 100), audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
}

function playCorrectSound() {
    if (SOUNDS.correct) {
        SOUNDS.correct.currentTime = 0;
        SOUNDS.correct.play().catch(e => console.warn("Audio play blocked:", e));
    }
}

function playWrongSound() {
    if (SOUNDS.wrong) {
        SOUNDS.wrong.currentTime = 0;
        SOUNDS.wrong.play().catch(e => console.warn("Audio play blocked:", e));
    }
}

// The focus prompt can flicker when the signal hovers around the threshold;
// one chime per distraction episode is enough (episodes run ≥5s before the
// breathing intervention takes over).
const ALERT_SOUND_COOLDOWN_MS = 6000;
let lastAlertSoundAt = 0;

function playAlertSound() {
    const now = performance.now();
    if (now - lastAlertSoundAt < ALERT_SOUND_COOLDOWN_MS) return;
    if (SOUNDS.alert) {
        lastAlertSoundAt = now;
        SOUNDS.alert.currentTime = 0;
        SOUNDS.alert.play().catch(e => console.warn("Audio play blocked:", e));
    }
}

function startBGM() {
    if (SOUNDS.bgmOcean) SOUNDS.bgmOcean.play().catch(e => console.warn("BGM Ocean blocked:", e));
    if (SOUNDS.bgmNature) SOUNDS.bgmNature.play().catch(e => console.warn("BGM Nature blocked:", e));
}

function stopBGM() {
    if (SOUNDS.bgmOcean) {
        SOUNDS.bgmOcean.pause();
        SOUNDS.bgmOcean.currentTime = 0;
    }
    if (SOUNDS.bgmNature) {
        SOUNDS.bgmNature.pause();
        SOUNDS.bgmNature.currentTime = 0;
    }
}

function configureRuntime(options = {}) {
    const {
        user = CONFIG.currentUser,
        lang = CONFIG.currentLang,
        difficulty = CONFIG.difficulty,
        testMode = CONFIG.testMode,
        trainingDurationSec = CONFIG.trainingDurationSec,
        studySubject = CONFIG.studySubject,
        studyDepth = CONFIG.studyDepth,
        inputMode = selectedInputMode,
        focusSource = CONFIG.focusSource,
        cameraConsent = CONFIG.cameraConsent,
        onResults = runtimeResultsHandler,
        onActive = null
    } = options;

    CONFIG.currentUser = user || null;
    CONFIG.currentLang = lang || CONFIG.currentLang;
    CONFIG.difficulty = difficulty || CONFIG.difficulty;
    CONFIG.testMode = ['training', 'challenge', 'study', 'lab', 'quick'].includes(testMode) ? testMode : CONFIG.testMode;
    CONFIG.trainingDurationSec = Math.max(30, Math.min(1800, Number(trainingDurationSec || CONFIG.trainingDurationSec || DEFAULT_TRAINING_DURATION_SEC)));
    CONFIG.studySubject = studySubject || CONFIG.studySubject;
    CONFIG.studyDepth = studyDepth || CONFIG.studyDepth;
    CONFIG.focusSource = focusSource || CONFIG.focusSource;
    CONFIG.cameraConsent = cameraConsent || CONFIG.cameraConsent;
    if (['idle', 'simulation', 'eeg'].includes(inputMode)) {
        selectedInputMode = inputMode;
    }
    runtimeResultsHandler = onResults || null;
    runtimeActiveHandler = typeof onActive === 'function' ? onActive : null;

    const displayUsernameEl = document.getElementById('display-username');
    if (displayUsernameEl && CONFIG.currentUser) {
        displayUsernameEl.textContent = CONFIG.currentUser;
    }

    document.body.dataset.lang = CONFIG.currentLang;
    document.documentElement.lang = CONFIG.currentLang === 'hk' ? 'zh-HK' : 'en';
    updateModeStatusUI();
    applySessionModeUI();
}

function startGameSession() {
    initGameSession();
}

// Experiment mode: one read-only snapshot of the live signal. The lab
// controller polls this once a second; it changes nothing in the runtime.
//   source  'eeg' | 'camera' | 'demo'
//   focus   the 0-100 value that is driving the boat right now
//   score   what the experiment logs as the focus score: the headset's own
//           raw reading in EEG mode, the same value as `focus` otherwise
//   signal  0-100 contact quality (EEG only, null otherwise)
//   bands   the eight raw band powers that came with the last reading
//   seq     counts headset readings, so a repeated value can be told apart
function getLabSample() {
    const source = selectedInputMode === 'eeg'
        ? 'eeg'
        : (CONFIG.focusSource === 'camera-ready' ? 'camera' : 'demo');
    const sample = {
        source,
        focus: Math.max(0, Math.min(100, Number(focusLevel) || 0)),
        score: null,
        signal: null,
        bands: null,
        seq: eegPacketSeq,
        fresh: true,
        hasFace: null,
        active: isGameActive,
        paused: Boolean(CONFIG.isPaused)
    };
    if (source === 'eeg') {
        sample.score = Number(latestEEG.attention) || 0;
        sample.signal = latestEEG.signal === null ? null : Number(latestEEG.signal);
        sample.bands = latestBands;
        sample.fresh = Date.now() - lastEEGDataTime < 2500;
    } else {
        sample.score = sample.focus;
        if (source === 'camera') {
            const tracking = getCameraTrackingStatus();
            sample.hasFace = Boolean(
                tracking.streamActive && tracking.modelReady && tracking.isPredicting
                && (tracking.hasFace || tracking.faceRecentlySeen)
            );
        }
    }
    return sample;
}

// Headset readings that arrived at or after `sinceMs` (performance.now ms),
// oldest first. Copies, so the reader cannot change the log.
function getLabPacketsSince(sinceMs = 0) {
    return labPacketLog.filter((p) => p.t >= sinceMs).map((p) => ({ ...p }));
}

function setLabRenderPaused(paused) {
    labRenderPaused = Boolean(paused);
}

function disposeGameSession() {
    activeGameSessionId += 1;
    labRenderPaused = false;
    isGameActive = false;
    document.body.classList.remove('challenge-session');
    document.body.classList.remove('study-session');
    document.body.classList.remove('lab-session');
    resetStudySession();
    stopBGM();
    clearStroopTimer();

    if (startupTimeoutId) {
        clearTimeout(startupTimeoutId);
        startupTimeoutId = null;
    }

    if (typeof gameLoop !== 'undefined' && gameLoop?.isRunning) {
        gameLoop.stop();
    }

    if (focusInterval) {
        clearInterval(focusInterval);
        focusInterval = null;
    }

    if (speedUpdateInterval) {
        clearInterval(speedUpdateInterval);
        speedUpdateInterval = null;
    }

    if (connectionWatchdogInterval) {
        clearInterval(connectionWatchdogInterval);
        connectionWatchdogInterval = null;
    }

    const questionPanel = document.getElementById('question-panel');
    if (questionPanel) questionPanel.style.display = 'none';

    const transitionLoader = document.getElementById('transition-loader');
    if (transitionLoader) {
        transitionLoader.style.display = 'none';
        transitionLoader.style.opacity = '0';
    }

    const countdown = document.getElementById('game-countdown');
    if (countdown) {
        countdown.classList.remove('active');
        countdown.style.display = 'none';
    }

    try {
        stopCameraPreview();
    } catch (e) {
        console.warn('Error stopping camera preview:', e);
    }

    leaveEEGMode(false);
}

async function activateEEGMode() {
    selectedInputMode = 'eeg';
    eegModeActive = true;
    isSimulationMode = false;

    if (focusInterval) {
        clearInterval(focusInterval);
        focusInterval = null;
    }

    resetFocusTelemetry(true);
    updateModeSelectionHelper(
        langText('準備連接頭帶', 'Getting the headband ready'),
        langText('搵緊已經配對嘅頭帶。', 'Looking for your paired headband.')
    );
    setEEGConnectionState(
        'searching',
        langText('搵緊已經配對嘅頭帶，同時開啟連接程式…', 'Looking for your paired headband and starting the link program…')
    );
    updateSimulationHint();

    const bridgeOk = await connectBLE();
    if (!bridgeOk) {
        return { ok: false, reason: 'bridge-unavailable' };
    }

    const liveResult = await waitForLiveEEG();
    if (!liveResult.ok) {
        if (liveResult.reason === 'no-live-data') {
            setEEGConnectionState(
                'warning',
                langText('連接程式接通咗，但未收到腦電波。請睇下頭帶開咗未、重新配對，再將感應器貼緊。', 'The link program is connected, but no brainwaves have arrived. Check that the headband is on, pair it again, and press the sensor on firmly.')
            );
        }
        return liveResult;
    }

    setEEGConnectionState(
        'streaming',
        langText('頭帶已經連接好，可以開始。', 'The headband is connected. You can start.')
    );
    // Remember that this machine is the EEG station. A page refresh or a trip
    // back to Home wipes the in-memory mode, and at a booth that meant
    // re-confirming the headset dialog for every single visitor.
    try { localStorage.setItem(EEG_STATION_KEY, '1'); } catch (e) { /* best-effort */ }
    return { ok: true, reason: 'live' };
}

// True when Real EEG has already been confirmed working on this machine, so the
// setup flow can go straight back to the headset instead of asking again.
function isEegStation() {
    try { return localStorage.getItem(EEG_STATION_KEY) === '1'; } catch (e) { return false; }
}

function clearEegStation() {
    try { localStorage.removeItem(EEG_STATION_KEY); } catch (e) { /* best-effort */ }
}

function setupLandingPage() {
    console.log("Setting up landing page...");
    const enterAppButtons = document.querySelectorAll('[data-enter-app]');
    enterAppButtons.forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            ROUTER.navigate('#login');
        });
    });

    // Back to Home from Auth Screen
    const btnBackAuth = document.getElementById('btn-back-home-auth');
    if (btnBackAuth) {
        btnBackAuth.addEventListener('click', (e) => {
            e.preventDefault();
            leaveEEGMode();
            ROUTER.navigate('#home');
        });
    }

    // Back to Home from Game UI
    const btnBackGame = document.getElementById('btn-back-home-game');
    if (btnBackGame) {
        btnBackGame.addEventListener('click', (e) => {
             // Confirm exit?
             if(confirm("Exit game and return to home? Progress will be lost.")) {
                 leaveEEGMode();
                 ROUTER.navigate('#home');
                 window.location.reload();
             }
        });
    }
}

// --- Data Visualization Modal Logic ---
window.showData = function(type) {
    const modal = document.getElementById('data-modal');
    const modalBody = document.getElementById('modal-body');
    
    if (!modal || !modalBody) return;
    
    let content = "";
    const lang = CONFIG.currentLang;
    
    if (type === 'focus') {
        content = `
            <h2 style="color: var(--primary-color); margin-bottom: 20px;">${lang === 'hk' ? '專注力提升數據' : 'Focus Improvement Data'}</h2>
            <p style="margin-bottom: 20px; color: var(--text-color);">
                ${lang === 'hk' 
                    ? '根據 500 名學生為期 8 週的測試，平均持續專注時間顯著提升。' 
                    : 'Based on an 8-week test with 500 students, average sustained focus time increased significantly.'}
            </p>
            
            <div class="data-chart-container">
                <div class="data-bar-group">
                    <div class="data-label"><span>Week 1</span><span>15 mins</span></div>
                    <div class="data-bar-bg"><div class="data-bar-fill" style="width: 25%"></div></div>
                </div>
                <div class="data-bar-group">
                    <div class="data-label"><span>Week 4</span><span>28 mins</span></div>
                    <div class="data-bar-bg"><div class="data-bar-fill" style="width: 46%"></div></div>
                </div>
                <div class="data-bar-group">
                    <div class="data-label"><span>Week 8</span><span>45 mins</span></div>
                    <div class="data-bar-bg"><div class="data-bar-fill" style="width: 75%"></div></div>
                </div>
            </div>
            
            <div style="margin-top: 30px; padding: 15px; background: rgba(14, 165, 233, 0.1); border-radius: 10px;">
                <strong style="color: var(--primary-color);">Insights:</strong>
                <ul style="margin-left: 20px; margin-top: 10px; color: var(--text-muted);">
                    <li>${lang === 'hk' ? '參與者報告課堂分心次數減少 60%。' : 'Participants reported 60% fewer distractions in class.'}</li>
                    <li>${lang === 'hk' ? '完成作業速度平均提升 30%。' : 'Homework completion speed increased by 30% on average.'}</li>
                </ul>
            </div>
        `;
    } else if (type === 'exam') {
        content = `
            <h2 style="color: #8b5cf6; margin-bottom: 20px;">${lang === 'hk' ? '考試焦慮改善' : 'Exam Anxiety Reduction'}</h2>
            <p style="margin-bottom: 20px; color: var(--text-color);">
                ${lang === 'hk' 
                    ? '透過 Alpha 波訓練，學生在測驗中的生理壓力指標顯著下降。' 
                    : 'Through Alpha wave training, students showed significantly lower physiological stress markers in mock exams.'}
            </p>
            
            <div class="data-chart-container">
                <div class="data-bar-group">
                    <div class="data-label"><span>Before Training (High Anxiety)</span><span>8.5/10</span></div>
                    <div class="data-bar-bg"><div class="data-bar-fill" style="width: 85%; background: #ef4444;"></div></div>
                </div>
                <div class="data-bar-group">
                    <div class="data-label"><span>After Training (Calm)</span><span>3.2/10</span></div>
                    <div class="data-bar-bg"><div class="data-bar-fill" style="width: 32%; background: #10b981;"></div></div>
                </div>
            </div>
             <div style="margin-top: 30px; padding: 15px; background: rgba(139, 92, 246, 0.1); border-radius: 10px;">
                <strong style="color: #8b5cf6;">Insights:</strong>
                <p style="margin-top: 10px; color: var(--text-muted);">
                    ${lang === 'hk' ? '心率變異度 (HRV) 分析顯示，受試者在解難題時更能保持冷靜。' : 'HRV analysis showed subjects remained calmer when solving difficult problems.'}
                </p>
            </div>
        `;
    } else if (type === 'memory') {
        content = `
            <h2 style="color: #10b981; margin-bottom: 20px;">${lang === 'hk' ? '記憶留存率比較' : 'Retention Rate Comparison'}</h2>
             <p style="margin-bottom: 20px; color: var(--text-color);">
                ${lang === 'hk' 
                    ? '專注力狀態下學習的內容，一週後的遺忘率明顯較低。' 
                    : 'Content learned in a focused state had a significantly lower forgetting rate after one week.'}
            </p>
            
            <div class="data-chart-container">
                <div class="data-bar-group">
                    <div class="data-label"><span>Standard Study</span><span>40% Retained</span></div>
                    <div class="data-bar-bg"><div class="data-bar-fill" style="width: 40%; background: #64748b;"></div></div>
                </div>
                <div class="data-bar-group">
                    <div class="data-label"><span>With EEG Focus Game</span><span>78% Retained</span></div>
                    <div class="data-bar-bg"><div class="data-bar-fill" style="width: 78%; background: #10b981;"></div></div>
                </div>
            </div>
        `;
    }
    
    modalBody.innerHTML = content;
    modal.style.display = 'flex';
    
    // Simple animation for bars
    setTimeout(() => {
        const bars = document.querySelectorAll('.data-bar-fill');
        bars.forEach(bar => {
            const width = bar.style.width;
            bar.style.width = '0';
            setTimeout(() => bar.style.width = width, 50);
        });
    }, 100);
}

window.closeDataModal = function() {
    const modal = document.getElementById('data-modal');
    if (modal) modal.style.display = 'none';
}

// Close on outside click
window.addEventListener('click', function(event) {
    const modal = document.getElementById('data-modal');
    if (event.target == modal) {
        modal.style.display = "none";
    }
});

// --- Expose for Testing ---
window.GAME_STATS = GAME_STATS;
window.ROUTER = ROUTER;
window.updateDigitDisplay = updateDigitDisplay;
window.getBoatLoadedPromise = () => boatLoadedPromise;

export {
    activateEEGMode,
    isEegStation,
    clearEegStation,
    CONFIG,
    GAME_STATS,
    ROUTER,
    compactStatusMessage,
    configureRuntime,
    connectBLE,
    connectBridge,
    disconnectBLE,
    disconnectBridge,
    disposeGameSession,
    enterSimulationMode,
    initApp,
    initGameSession,
    leaveEEGMode,
    renderResults,
    renderSessionDashboard,
    renderHistoryTrend,
    renderStudyHistoryTrend,
    exportStudyCsv,
    exportStudyPdf,
    setEEGConnectionState,
    showResults,
    startGameSession,
    setQualityMode,
    setCameraDistanceScale,
    setBgmVolume,
    setSfxVolume,
    setSettingsPause,
    getQualitySettings,
    getLabSample,
    getLabPacketsSince,
    setLabRenderPaused,
    switchLanguage,
    switchEnvironment,
    updateFocusFromEEG,
    updateModeSelectionHelper,
    updateModeStatusUI,
    updateSimulationHint
};
