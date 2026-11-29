# Science Fair & long-term — NeuroFocus Lab

> Latest: 2026-11-29 · related: [TALE.md](TALE.md) · [README](../README.md)

## To-do
| # | Task | Owner | Done |
|---|---|---|---|
| 1 | Windows + MindWave 2 working end to end（[README › 排解問題](../README.md#3-排解問題)） | Steven | ☐ |
| 2 | Consent form（student + parent, nickname only, data deletable） | Jaslene | ☐ |
| 3 | Fix the study protocol below and write it down **before** collecting data | Wong Yu | ☐ |
| 4 | Collect **n ≈ 40**（≥ 20 per order） | All | ☐ |
| 5 | Analysis（paired tests, see below） | Wong Yu · Steven | ☐ |
| 6 | Hardware-independent bridge（Web Serial / BrainFlow） | Steven | ☐ |
| 7 | *During study*: reminder + breathing in Lab | Steven | ☐ |
| 8 | *After study*: trend page + study–break schedule | Steven | ☐ |
| 9 | Two-week re-test（habit loop） | All | ☐ |

## Study protocol（n ≈ 40）
| Item | Plan |
|---|---|
| Design | Within-subject: every student does A and B; order balanced by the site（2:2 blocks） |
| Comparisons | Main: phone on desk vs put away. Optional: lyrics vs no lyrics |
| Measure | Continuous 15 + 5 + 15 min（real study）**or** colour-word 90 s × 2（short sessions） — choose one and keep it for everyone |
| Input | Windows + MindWave 2 only; fallback **off**; demo / camera runs excluded |
| Outcomes | Focus mean, own index（β / (θ+α)）, self-rating, task accuracy / RT（colour-word only） |
| Exclusion | Part with < ⅔ good-signal seconds → brainwaves excluded for that student（self-rating kept）; report how many |
| Power | Paired design, n = 40 detects a medium effect（dz ≈ 0.45）with ~80 % power at α = 0.05 |
| Analysis | Paired t-test（or Wilcoxon if skewed）per outcome; report effect size + 95 % CI; check order effect（A-first vs B-first） |
| Reporting | All runs, including weak-signal and null results; no "proof" wording |

Data files: `summary` / `study-summary` CSV per account → merge in Sheets / Python.

## Hardware & cross-platform
| Device | Open? | Platforms | Approx. price* | Fit |
|---|---|---|---|---|
| MindWave Mobile 2（current） | Protocol public, algorithm closed | Windows, Linux, Android（not macOS） | ~US$100–150 | Cheapest; 1 sensor; "attention" is a black box |
| Muse 2 / Muse S | Closed, open SDK / `muse-js` | Win / Mac / Android / iOS（BLE, Web Bluetooth in Chrome） | ~US$250 | Best cross-device value; 4 channels |
| OpenBCI Ganglion | Hardware + software open | Win / Mac / Linux（BLE） | ~US$500 + electrodes | Best open option for a school lab |
| OpenBCI Cyton | Fully open | Win / Mac / Linux | ~US$1,000+ | Research grade, 8–16 channels |
| PiEEG / HackEEG / FreeEEG32 | Open hardware | Raspberry Pi / Arduino | varies（DIY） | STEAM build project, soldering needed |

\*Check current prices on the makers' sites.

Path: keep MindWave for the Science Fair → add **BrainFlow**（open source, one API for OpenBCI, Muse and others）or **Web Serial / Web Bluetooth** in Chrome → no Python bridge, works on Mac.

## Features roadmap
| Stage | Feature | Status |
|---|---|---|
| Before study | Comparisons（phone / lyrics / music / custom） | ✅ |
| Before study | More presets（noise, tidy desk, study time） | ☐ |
| During study | Continuous measurement + markers + autosave | ✅ |
| During study | Gentle reminder + 30 s breathing when focus keeps dropping | ☐（exists in old training mode） |
| During study | No-headband mode: timer + self-rating | ☐ |
| After study | Trend over weeks, personalised study–break schedule | ☐ |
| After study | Two-week re-test of the same question | ☐ |

## Positioning
- For students, self-directed: the student chooses, owns and deletes the data; teachers don't see individual results.
- Not a medical device; no diagnosis.
- Competitors: Neurable MW75 Neuro（≈US$700, office workers）, Muse, Neurosity Crown — ours: low cost, personal experiments, honest reporting.

## Self-assessment（/100, 2026-11-29）
| Area | Now | Target（SF） | What moves it |
|---|---|---|---|
| Problem & idea | 80 | 85 | Survey of students' real distractions |
| Technical build | 85 | 90 | Hardware-independent bridge |
| Method | 70 | 85 | Protocol above, written before data |
| Data & results | 30 | 80 | n ≈ 40 real EEG |
| Honesty & transparency | 90 | 90 | Keep labels（fallback, prediction） |
| UX & design | 80 | 85 | Fewer choices on first use |
| Market & impact | 55 | 70 | Cross-device + school trial |
| **Overall** | **≈70** | **≈84** | |
