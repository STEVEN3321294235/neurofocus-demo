"""How many students and breaks does the before / after comparison need?

SIMULATED students only. Each student has their own on-time rate. After getting
a recipe the rate goes up by the same step for everyone, or not at all. A
student "improved" when they come back on time more often after than before; the same
number counts as NOT improved. The result is called clear when enough students
improved that luck alone would do it less than 5 times in 100 (sign test).

    python3 scripts/sim_how_many.py
"""
import random
from math import comb

RUNS = 4000
USUAL = 0.50        # on-time share before (assumed)
SPREAD = 0.15       # how different students are (assumed)


def needed(n):
    """Fewest improved students, out of n, that luck rarely gives."""
    for up in range(n // 2 + 1, n + 1):
        if 2 * sum(comb(n, k) for k in range(up, n + 1)) / 2 ** n < 0.05:
            return up
    return n + 1


def chance(students, breaks, step):
    hits, target = 0, needed(students)
    for _ in range(RUNS):
        up = 0
        for _ in range(students):
            p = min(0.95, max(0.05, random.gauss(USUAL, SPREAD)))
            q = min(0.98, p + step)
            before = sum(random.random() < p for _ in range(breaks))
            after = sum(random.random() < q for _ in range(breaks))
            up += after > before
        hits += up >= target
    return hits / RUNS


def main():
    random.seed(1)
    print("students needed to improve:", {n: needed(n) for n in (6, 10, 11, 12, 13, 14, 15, 30)})
    print("chance of a clear result")
    print("students  breaks each side   no effect   50%->65%   50%->80%")
    for students in (6, 12, 15, 30):
        for breaks in (4, 8):
            cells = [chance(students, breaks, s) for s in (0, 0.15, 0.30)]
            print(f"{students:5d} {breaks:12d}      " + "".join(f"{c:11.0%}" for c in cells))


if __name__ == "__main__":
    main()
