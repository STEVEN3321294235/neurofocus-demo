"""Pet days against plain-timer days: how many students, how many days, and
what counts as a clear result?

SIMULATED students only. The app draws lots for each pair of study days, so
every student has the same number of days with the pet and without it. The one
number is LOST MINUTES PER STUDY HOUR: minutes past the end of a break, plus
minutes in other apps while studying (each time counted up to 30).

The rule in docs/EXPERIMENT.md needs both:
    1. averaged over everyone, pet days lose at least 20% less
    2. at least two thirds of the students lose less on their pet days

It must hold for two ways of counting:
    phone     everything the phone recorded
    checked   the same, without the times the student said "I was already
              back, I just forgot to press"
The second way matters because the pet's nudges also remind people to press
the button. Without it, forgotten presses can fake a result (second table).

Assumed, not measured: about 15 lost minutes an hour without the pet, two
breaks and about 75 minutes of study a day, big ups and downs between days, a
pet that helps some students more than others, and 8 in 10 forgotten presses
owned up to.

    python3 scripts/sim_pet_days.py        (about 10 seconds)
"""
import random
from multiprocessing import Pool

RUNS = 2000
CAP = 30
OWN_UP = 0.8


def lost_per_hour(days, keep, person, forget):
    """`keep` = share of each delay that is left (1 = the pet does nothing)."""
    late, on_time, leaves, away = person
    phone = checked = hours = 0.0
    for _ in range(days):
        mood = random.lognormvariate(0, 0.35)
        h = max(0.6, random.gauss(1.25, 0.3))
        hours += h
        delays = [0 if random.random() < on_time + (1 - on_time) * (1 - keep) * 0.5
                  else random.expovariate(1 / (late * mood * keep)) for _ in range(2)]
        t = random.expovariate(leaves * mood)
        while t < h:
            delays.append(random.expovariate(1 / (away * keep)))
            t += random.expovariate(leaves * mood)
        for real in delays:
            if random.random() < forget:  # back at the desk, button not pressed
                shown = min(CAP, real + random.expovariate(1 / 12))
                phone += shown
                checked += 0 if random.random() < OWN_UP else shown
            else:
                phone += min(CAP, real)
                checked += min(CAP, real)
    return phone / hours, checked / hours


def chance(job):
    """Share of trials that look clear: by the phone alone, and by both counts."""
    students, days, cut, forget_off, forget_on = job
    random.seed(repr(job))
    phone_only = both = 0
    for _ in range(RUNS):
        total = [0.0] * 4
        better = [0, 0]
        for _ in range(students):
            person = (random.lognormvariate(2.1, 0.5), min(0.7, max(0.05, random.gauss(0.3, 0.12))),
                      max(0.3, random.gauss(2, 1)), random.lognormvariate(0.8, 0.4))
            keep = 1 - min(0.95, max(-0.3, random.gauss(cut, 0.15))) if cut else 1
            off, on = lost_per_hour(days, 1, person, forget_off), lost_per_hour(days, keep, person, forget_on)
            for way in (0, 1):
                total[way] += off[way]
                total[way + 2] += on[way]
                better[way] += on[way] < off[way]
        ok = [total[w + 2] <= 0.8 * total[w] and better[w] >= students * 2 / 3 for w in (0, 1)]
        phone_only += ok[0]
        both += ok[0] and ok[1]
    return phone_only / RUNS, both / RUNS


def main():
    cuts = (0, 0.20, 0.33, 0.50)
    plain = [(s, d, c, 0, 0) for s in (12, 15) for d in (3, 4, 5) for c in cuts]
    forgot = [(s, 5, c, a, b) for s in (12, 15) for a, b in ((0.10, 0.03), (0.20, 0.05)) for c in (0, 0.33)]
    with Pool() as pool:
        out = dict(zip(plain + forgot, pool.map(chance, plain + forgot, chunksize=1)))
    print("1. Chance of a clear result, if the pet really cuts lost time by ...")
    print("students  days with + without   nothing    a fifth    a third    a half")
    for s in (12, 15):
        for d in (3, 4, 5):
            print(f"{s:8d} {d:12d} + {d}      " + "".join(f"{out[(s, d, c, 0, 0)][1]:11.0%}" for c in cuts))
    print("\n2. Some returns are real but the button is not pressed (5 + 5 days)")
    print("students  forgotten without / with pet   real cut   phone only   both counts")
    for s, d, c, a, b in forgot:
        x, y = out[(s, d, c, a, b)]
        print(f"{s:8d} {a:21.0%} / {b:<5.0%} {'a third' if c else 'nothing':>12s} {x:12.0%} {y:13.0%}")


if __name__ == "__main__":
    main()
