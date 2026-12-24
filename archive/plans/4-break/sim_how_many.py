"""How many students does the before / after comparison need, and what counts
as a clear result?

SIMULATED students only. Each has 8 breaks before and 8 after. A student's gain
is the number of on-time returns after, minus before.

The rule in archive/plans/4-break/MEASUREMENT_3_STAGES.md needs both:
    1. all gains added up reach TOTAL_NEEDED for that many students
    2. more than half of the students gained at least one
It is compared with an older rule that only counted how many students improved
(12 students: at least 10), which throws away how much each one gained.

Assumed, not measured: students start at about 3.5 of 8, differ from each
other, drift a little from week to week, and do not all gain the same.

    python3 archive/plans/4-break/sim_how_many.py
"""
import random
from math import comb

RUNS = 8000
BREAKS = 8
START, SPREAD = 0.44, 0.15   # on-time share before, and how much students differ
DRIFT = 0.10                 # good weeks and bad weeks
UNEVEN = 0.10                # some students gain more than others
TOTAL_NEEDED = {10: 13, 11: 14, 12: 15, 13: 17, 14: 18, 15: 19, 30: 30}


def on_time(p):
    return sum(random.random() < min(0.98, max(0.02, p)) for _ in range(BREAKS))


def gains(students, extra):
    """`extra` = how many more on-time returns out of 8 the method really gives."""
    out = []
    for _ in range(students):
        p = random.gauss(START, SPREAD)
        step = random.gauss(extra / BREAKS, UNEVEN) if extra else 0
        out.append(on_time(p + step + random.gauss(0, DRIFT)) - on_time(p + random.gauss(0, DRIFT)))
    return out


def clear(g):
    return sum(g) >= TOTAL_NEEDED[len(g)] and sum(x > 0 for x in g) > len(g) / 2


def old_rule(g):
    n, up = len(g), sum(x > 0 for x in g)
    return up > n / 2 and 2 * sum(comb(n, k) for k in range(up, n + 1)) / 2 ** n < 0.05


def main():
    random.seed(1)
    print("chance of a clear result, by how many more returns out of 8 each student really gains")
    print("students  total needed  over half   none    +1    +2    +3   | old rule at +2")
    for n, total in TOTAL_NEEDED.items():
        cells = []
        for extra in range(4):
            runs = [gains(n, extra) for _ in range(RUNS)]
            cells.append(sum(map(clear, runs)) / RUNS)
            if extra == 2:
                old = sum(map(old_rule, runs)) / RUNS
        print(f"{n:8d} {total:13d} {n // 2 + 1:10d}" + "".join(f"{c:6.0%}" if i else f"{c:7.1%}" for i, c in enumerate(cells)) + f"   | {old:8.0%}")


if __name__ == "__main__":
    main()
