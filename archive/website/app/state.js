const state = {
    route: 'home',
    lang: 'hk',
    theme: 'dark',
    currentUser: null,
    authView: 'login',
    testMode: 'training',
    trainingDurationSec: 180,
    inputMode: 'idle',
    setupStep: 'test',
    difficulty: null,
    cameraConsent: 'unknown',
    focusSource: 'simulation-fallback',
    environment: 'ocean',
    studySubject: null,
    studyDepth: null,
    // Experiment mode: how each condition is measured. 'stroop' = the
    // colour-word test (default, unchanged); 'continuous' = studying, with
    // only the brainwave log and the self-rating.
    labMeasure: 'stroop',
    labCondMin: 15,
    // What the test compares: 'phone' (default), 'lyrics', 'music', 'custom'.
    labVariable: 'phone',
    labCustom: { q: '', a: '', b: '' },
    labSwitchMin: 5,
    // Set when carrying on an unfinished study test after a crash or reload.
    labResume: false,
    // Experiment: when the headband sends nothing, carry on with the simulated
    // curve instead of stopping (a choice in Setup, off by default). The
    // results then say so. labFellBack marks the test where it happened.
    labEegFallback: false,
    labFellBack: false
};

const listeners = new Set();

export function getState() {
    return state;
}

export function setState(patch) {
    const next = typeof patch === 'function' ? patch(state) : patch;
    Object.assign(state, next || {});
    listeners.forEach((listener) => listener(state));
    return state;
}

export function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function resetFlowState() {
    setState({
        testMode: 'training',
        trainingDurationSec: 180,
        inputMode: 'idle',
        setupStep: 'test',
        difficulty: null,
        authView: 'login',
        cameraConsent: 'unknown',
        focusSource: 'simulation-fallback',
        environment: 'ocean',
        studySubject: null,
        studyDepth: null,
        labMeasure: 'stroop',
        labResume: false,
        labFellBack: false
    });
}
