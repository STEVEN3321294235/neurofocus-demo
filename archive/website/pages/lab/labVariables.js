// What the experiment compares (the independent variable).
//
// Every test still compares exactly two conditions, kept under the internal
// codes 'on' and 'off' so the analysis, colours and files work unchanged:
//   'on'  = the condition expected to distract (shown in blue)
//   'off' = the other one (shown in gold)
//
// 'phone' is the original comparison. Its records carry NO `variable` field,
// so colour-word records and files stay exactly as they were. Every other
// choice stores its resolved names in the record (`variable`), so the results
// page and the files show the names used when the test was run.

import { t } from '../../app/i18n.js?v=2026-07-28-2';

export const VARIABLE_IDS = ['phone', 'lyrics', 'music', 'custom'];

const PRESETS = {
    lyrics: { question: 'var_lyrics_q', on: 'var_lyrics_on', off: 'var_lyrics_off', placeOn: 'var_lyrics_place_on', placeOff: 'var_lyrics_place_off' },
    music: { question: 'var_music_q', on: 'var_music_on', off: 'var_music_off', placeOn: 'var_music_place_on', placeOff: 'var_music_place_off' }
};

const clip = (text, max) => String(text || '').trim().slice(0, max);

// Resolved names for a new test, from the Setup choice.
//   measure 'continuous' uses "phone put away" for the phone comparison.
export function resolveVariable(id, custom = {}, measure = 'stroop') {
    if (id === 'lyrics' || id === 'music') {
        const p = PRESETS[id];
        return {
            id,
            question: t(p.question),
            on: t(p.on),
            off: t(p.off),
            placeOn: t(p.placeOn),
            placeOff: t(p.placeOff)
        };
    }
    if (id === 'custom') {
        const on = clip(custom.a, 40) || t('var_custom_a_default');
        const off = clip(custom.b, 40) || t('var_custom_b_default');
        return {
            id,
            question: clip(custom.q, 120) || t('var_custom_q_default'),
            on,
            off,
            placeOn: on,
            placeOff: off
        };
    }
    return {
        id: 'phone',
        question: t('lab_question'),
        on: t('lab_cond_on'),
        off: t(measure === 'continuous' ? 'study_cond_off' : 'lab_cond_off'),
        placeOn: t('lab_place_on'),
        placeOff: t(measure === 'continuous' ? 'study_place_off' : 'lab_place_off')
    };
}

// Names for a saved record (old records have no `variable`: the phone names).
export function labelsFor(session) {
    if (session && session.variable) {
        return { question: session.variable.question, on: session.variable.on, off: session.variable.off, id: session.variable.id };
    }
    return {
        id: 'phone',
        question: t('lab_question'),
        on: t('lab_cond_on'),
        off: t(session && session.measure === 'continuous' ? 'study_cond_off' : 'lab_cond_off')
    };
}

// Records with the same comparison belong in one summary file.
export function variableKey(session) {
    const v = session && session.variable;
    return v ? `${v.id}|${v.on}|${v.off}` : 'phone';
}
