"""How many students and breaks does the before / after comparison need?

SIMULATED students only. Each student has their own on-time rate. After getting
a recipe the rate goes up by the same step for everyone, or not at all. A
student "improved" when their own on-time share is higher after than before.
The result is called clear when enough students improved that luck alone would
do it less than 5 times in 100 (two-sided sign test, ties left out).

    python3 scripts/sim_how_many.py
"""
import random
from math import comb

RUNS = 4000
USUAL = 0.50        # on-time share before (assumed)
SPREAD = 0.15       # how different students are (assumed)


def clear(up, down):
    n = up + down
    if up <= down:
        return False
    return 2 * sum(comb(n, k) for k in range(up, n + 1)) / 2 ** n < 0.05


def chance(students, breaks, step):
    hits = 0
    for _ in range(RUNS):
        up = down = 0
        for _ in range(students):
            p = min(0.95, max(0.05, random.gauss(USUAL, SPREAD)))
            q = min(0.98, p + step)
            before = sum(random.random() < p for _ in range(breaks))
            after = sum(random.random() < q for _ in range(breaks))
            up += after > before
            down += after < before
        hits += clear(up, down)
    return hits / RUNS


def main():
    random.seed(1)
    print("students needed to improve:", {n: next(k for k in range(n + 1) if clear(k, n - k)) for n in (6, 12, 20, 30)})
    print("chance of a clear result")
    print("students  breaks each side   no effect   50%->65%   50%->80%")
    for students in (6, 12, 20, 30):
        for breaks in (4, 8):
            cells = [chance(students, breaks, s) for s in (0, 0.15, 0.30)]
            print(f"{students:5d} {breaks:12d}      " + "".join(f"{c:11.0%}" for c in cells))


if __name__ == "__main__":
    main()
