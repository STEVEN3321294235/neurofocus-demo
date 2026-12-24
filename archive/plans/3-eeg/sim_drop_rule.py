"""How often does the "focus drop" rule fire by chance, and how close is it?

SIMULATED numbers only: no real brainwaves. It checks the rule in
archive/plans/3-eeg/SF_EEG_PLAN.md before any headset data exists, so the rule is fixed
first. The noise settings are assumptions; replace them with values measured
from the first real sessions and run again.

    python3 archive/plans/3-eeg/sim_drop_rule.py
"""
import random
import statistics as st

MINUTES = 90
BASE = range(2, 17)      # minutes 3-17: the student's own baseline that day
ROLL = 5                 # rolling median, minutes
HOLD = 5                 # the drop must last this many minutes in a row
FALL = 0.75              # index 25% lower once tired (assumed)


def session(drop_at, sd, phi=0.6):
    """One index value per minute: 1.0 plus noise, sliding down after drop_at."""
    e, out = 0.0, []
    for m in range(MINUTES):
        e = phi * e + random.gauss(0, sd * (1 - phi * phi) ** 0.5)
        level = 1.0
        if drop_at is not None and m >= drop_at:
            level = 1 - (1 - FALL) * min(1, (m - drop_at) / 10)
        out.append(level + e)
    return out


def find_drop(x, margin):
    """First minute of a HOLD-minute run with the rolling median under the line."""
    line = st.median(x[m] for m in BASE) * (1 - margin)
    run = 0
    for m in range(BASE.stop + ROLL - 1, len(x)):
        run = run + 1 if st.median(x[m - ROLL + 1:m + 1]) < line else 0
        if run == HOLD:
            return m - HOLD + 1
    return None


def clear_pattern(drops, need=5, window=15):
    """8 sessions -> True when at least `need` drops sit near their median."""
    found = [d for d in drops if d is not None]
    if len(found) < need:
        return False
    mid = st.median(found)
    return sum(abs(d - mid) <= window for d in found) >= need


def main(n=3000):
    random.seed(1)
    print("noise  margin  false alarm  found  typical error (min)")
    for sd in (0.10, 0.15, 0.20):
        for margin in (0.10, 0.15, 0.20):
            fa = sum(find_drop(session(None, sd), margin) is not None for _ in range(n)) / n
            hits = [find_drop(session(55, sd), margin) for _ in range(n)]
            ok = [h - 55 for h in hits if h is not None and h >= 50]
            err = st.median(ok) if ok else float("nan")
            print(f"{sd:.2f}   {margin:.2f}    {fa:6.0%}      {len(ok)/n:5.0%}   {err:+.0f}")
    print("\n8 sessions, margin 0.20, at least 5 drops within 15 min of their median")
    for sd in (0.10, 0.15, 0.20):
        r = n // 5
        none = sum(clear_pattern([find_drop(session(None, sd), 0.2) for _ in range(8)]) for _ in range(r)) / r
        real = sum(clear_pattern([find_drop(session(round(random.gauss(55, 12)), sd), 0.2) for _ in range(8)])
                   for _ in range(r)) / r
        print(f"noise {sd:.2f}: wrong 'clear pattern' {none:4.0%}   real pattern found {real:4.0%}")
    print("\nsessions  90% of the time, error of the median drop time (day-to-day SD 12 min)")
    for k in (3, 6, 8, 12):
        errs = sorted(abs(st.median(random.gauss(0, 12) for _ in range(k))) for _ in range(n))
        print(f"{k:5d}     within {errs[int(0.9 * n)]:.0f} min")


if __name__ == "__main__":
    main()
