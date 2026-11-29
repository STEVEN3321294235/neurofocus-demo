# TALE 2026 — NeuroFocus Lab

> Update of *TALE Prep.（11/28）* · latest: 2026-11-29 · related: [SF_LONG_TERM.md](SF_LONG_TERM.md) · [README](../README.md)

## Event
| Item | Detail |
|---|---|
| Date | 12/3（四） |
| Assembly | 09:30 · 115B · test equipment |
| Session | 10:00–12:00 · **30 min = 20 min presentation + 10 min Q&A** |
| Team | Tsz Yin（Mag）、Jaslene、Steven、Wong Yu · Teacher: Ms Wong |

## To-do
| Date | Task | Owner | Done |
|---|---|---|---|
| 11/29（日） | Read own script aloud, time it | All | ☐ |
| 11/29（日） | Back up all pilot CSV / video / photos | Steven | ☐ |
| 11/29（日） | Download slide assets: [`canva-export/`](../canva-export/) | Steven | ☐ |
| 11/30（一） | Online script run-through (no experiments today) | All | ☐ |
| 11/30（一） | Update script parts 3 / 5 / 7 (see *Script changes*) | Steven · Wong Yu | ☐ |
| 12/1（二） | **Video final MP4** + **slides final** | Steven | ☐ |
| 12/1（二） | Windows EEG check with [README › 排解問題](../README.md#3-排解問題) | Steven | ☐ |
| 12/2（三） | Full rehearsal at school: slides + video + 10 min Q&A | All | ☐ |
| 12/3（四） | 09:30 test equipment · 10:00 start | All | ☐ |

## Rundown（20 min）
| Time | Part | Owner | Form |
|---|---|---|---|
| 0:00–1:30 | 1. Opening question | Tsz Yin | Live |
| 1:30–3:30 | 2. Where we started | Jaslene | Live |
| 3:30–6:00 | 3. Study companion: before / during / after | Steven | Live |
| 6:00–10:00 | 4. Demo video | Steven | Recorded（4 min） |
| 10:00–12:30 | 5. How we read results honestly | Wong Yu | Live |
| 12:30–14:30 | 6. Privacy & how we differ | Jaslene | Live |
| 14:30–17:00 | 7. Next steps | Wong Yu | Live |
| 17:00–19:00 | 8. Closing | Tsz Yin | Live |
| 19:00–20:00 | Buffer | — | — |

Q&A split: technology → Steven · data & pilot → Wong Yu · direction → Tsz Yin · design & privacy → Jaslene.
Rule: one-line answer first, then one example; untested → *"We haven't tested that yet."*

## Status（2026-11-29）
**Done**
- Colour-word test（≈5 min）: check → practice 20 s → rest 30 s → condition 1 90 s → switch 30 s → condition 2 90 s.
- **Continuous measurement（studying）**: each part 15 min（settable）, switch 5 min, brainwaves + self-rating only; key **M** marks events; autosave + resume after crash; screen kept on.
- **Comparisons**: phone on desk / away · music with lyrics / without · music / quiet · custom A / B.
- 1-minute try-out（demo only）.
- Fair design: fixed 120-question bank, 2:2 random order per comparison, breathing prompts off during tests.
- Data: raw 8 brainwave bands; brainwaves not counted below ⅔ good signal; 3 CSV + PDF（A4）+ PNG export.
- **EEG fallback**（opt-in）: headband sends nothing → simulated EEG, results page says so.
- New code merged to `main`（check Vercel shows the new version）.

**Not done**
- Real headband with real participants（11/29 pilot: MindWave 2 + MacBook did not connect）.
- *During study*: gentle reminder + breathing for low focus in Lab.
- *After study*: long-term trend, personalised study–break schedule.

## Pilot 11/29（facts for part 5 & slides）
| Test | Question | Part length | Self-rating A → B | Brainwaves |
|---|---|---|---|---|
| 1 | Phone on desk → put away | 15 min | **6 → 8** | not measured（fallback, simulated） |
| 2 | Music with lyrics → no lyrics | 15 min | **3 → 5** | not measured（fallback, simulated） |

- One participant per test; extra session with lyrics / focus music was run in the website's mode, EEG failed there too.
- Cause: MindWave Mobile 2 uses Bluetooth Classic SPP; on macOS it pairs but sends no data → **use Windows**.
- Usable: self-ratings, observation notes, photos / video of participants wearing the headband.
- Prediction for test 2（researcher's estimate, **not measured**）: lyrics ≈ 60, no lyrics ≈ 71 → [`prediction-test2.png`](../canva-export/charts/prediction-test2.png).

## Slide assets
| File | Use |
|---|---|
| [`canva-export/charts/ratings-test1.png`](../canva-export/charts/ratings-test1.png) | Test 1 result（real self-ratings） |
| [`canva-export/charts/ratings-test2.png`](../canva-export/charts/ratings-test2.png) | Test 2 result（real self-ratings） |
| [`canva-export/charts/prediction-test2.png`](../canva-export/charts/prediction-test2.png) | Hypothesis slide only |
| [`canva-export/test1-phone/`](../canva-export/test1-phone/) | Results page + figures + PDF + CSV（EEG fallback, labelled） |
| [`canva-export/test2-lyrics/`](../canva-export/test2-lyrics/) | Same for test 2 |

Keep the words **"EEG mode · fallback（simulated）"** and **"Prediction"** on every slide that shows them.

## Script changes（from the 11/28 draft）
**Part 3（Steven）** — after the colour-word paragraph, add:
> For real study sessions there is a second way to measure. You simply study for fifteen minutes in each situation, while the headband records your brainwaves, and then you rate how focused you felt.

Replace "Our question bank covers phones, music, noise and study time." with:
> Right now you can compare your phone on the desk or put away, music with or without lyrics, music or quiet, or set your own A and B.

**Part 5（Wong Yu）** — signal rule: add *"For a fifteen-minute study session, it's two thirds of the time."* Use **version C** for the ending:
> On Sunday we ran our first pilot: two fifteen-minute study tests. The headband didn't connect to our MacBook, so the system switched to simulated brainwaves, and we only count the self-ratings. In both tests, the student felt more focused without the distraction: six to eight with the phone away, three to five without lyrics. That's one person per test, so it proves nothing yet. What it does show is that the full process works, and it told us exactly what to fix: we'll use a Windows laptop for the real headband.

**Part 7（Wong Yu）** — "we'll open up the whole question bank" → *"we've started: lyrics, music and your own A/B are already built."*

## Demo video（4 min）
- Content: website recording（English UI, Chrome full screen, 1920×1080）+ pilot footage.
- Real headband footage only from **Windows**; otherwise the screen shows the fallback / demo label and the voice-over says *"This is simulated data."*
- Speed-up: record at normal speed, mark "2× speed" when sped up.
- Hand-in 12/1（二）night as MP4; play the local file on 12/3, not YouTube.
- Backup: Steven gives a 30-second spoken summary, then goes to part 5.

## Q&A additions
| Owner | Question | Answer |
|---|---|---|
| Steven | Why simulated data in the pilot? | The headband didn't connect to a Mac. We kept going so the process could be tested, labelled it as simulated, and count only the self-ratings. |
| Steven | Only works on Windows? | Only the small bridge program depends on the computer; next we move to Web Serial / BrainFlow so other computers and headbands work. |
| Wong Yu | One person per test? | It's a pilot to test the process. For the Science Fair we plan about 40 students, each doing both situations in balanced order. |
| Wong Yu | Is 60 vs 71 your result? | No, it's our prediction. The next EEG test checks it. |
| Steven | Why a cheap single-sensor headband? | Low cost for students; we never trust its score alone and always compare with self-rating and task performance. |

Existing Q&A from 11/28 stays: black box, bad signal, why colour-word, long-term effect, keeping students, Pomodoro, no headband, question bank, Neurable（≈US$700, office workers）, privacy, not a medical device.
