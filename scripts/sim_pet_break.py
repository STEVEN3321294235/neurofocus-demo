"""How soon can the pet tell which kind of break brings a student back fastest?

SIMULATED students only. Three kinds of break, tried equally often. The student
comes back on time 4 times in 10, otherwise late by a random number of minutes.
With their best kind, the delays are a third (or a half) shorter. The pet's
pick is simply the kind with the shortest average delay so far.

    python3 scripts/sim_pet_break.py
"""
import random

RUNS = 20000


def pick_is_best(tries, shorter):
    mean = random.lognormvariate(2.1, 0.5)
    average = []
    for kind in range(3):
        m = mean * (1 - shorter) if kind == 0 else mean
        average.append(sum(0 if random.random() < 0.4 else random.expovariate(1 / m) for _ in range(tries)))
    return average[0] == min(average)


def main():
    random.seed(1)
    print("chance the pet's pick is truly the best (a blind guess is 33%)")
    print("breaks so far   best kind is a third shorter   half shorter")
    for tries in (3, 4, 7, 10, 20):
        cells = [sum(pick_is_best(tries, s) for _ in range(RUNS)) / RUNS for s in (1 / 3, 0.5)]
        print(f"{3 * tries:13d} {cells[0]:22.0%} {cells[1]:22.0%}")


if __name__ == "__main__":
    main()
