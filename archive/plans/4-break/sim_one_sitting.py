"""Can one sitting tell a student which of two study methods suits them?

SIMULATED ratings only, no real students. A student rates each round 1-10.
Two ways to spend the sitting:
    A B        each method once; the second one is done when more tired
    A B B A    each method twice; tiredness adds up to the same on both sides

Rule for A B B A, as in the version 4 plan: totals 2 or more apart, take the
higher one; closer than that, the student takes the one they like. The worst
case is assumed here: what they like is a coin toss.

"right" = how often the better method is picked.
"cost"  = points lost on average by sometimes picking the wrong one.

    python3 archive/plans/4-break/sim_one_sitting.py
"""
import random

TIRED = 0.5      # points lost per extra round (assumed)
RUNS = 20000


def rate(better_by, round_no, noise):
    score = 6 + better_by - TIRED * round_no + random.gauss(0, noise)
    return min(10, max(1, round(score)))


def right(order, better_by, noise, clear_gap):
    """B really is the better method. Share of runs in which B is picked."""
    wins = 0.0
    for _ in range(RUNS):
        gap = 0
        for i, method in enumerate(order):
            gap += rate(better_by, i, noise) if method == "B" else -rate(0, i, noise)
        wins += 0.5 if abs(gap) < clear_gap else gap > 0
    return wins / RUNS


def main():
    random.seed(1)
    print("rating noise  B better by   A B right   A B B A right   A B B A cost (of 10)")
    for noise in (1.0, 1.5, 2.0):
        for better_by in (0.5, 1, 2):
            once = right("AB", better_by, noise, 1)
            twice = right("ABBA", better_by, noise, 2)
            print(f"{noise:8.1f} {better_by:12.1f} {once:12.0%} {twice:13.0%} {better_by * (1 - twice):16.2f}")


if __name__ == "__main__":
    main()
