"""Can the desk pet learn how long a student usually studies before tiring,
using only its own question "tired yet?"

SIMULATED students only. The rule in docs/APP.md:
    first question after 15 minutes
    "still fine"            -> next round, ask 5 minutes later
    "tired" / "drifted off" -> next round, ask 5 minutes earlier
    never earlier than 10 or later than 45 minutes
The pet's guess is the average asking time over the second half of the rounds.

Assumed: a student tires after a different time each round (usual time, give or
take SWING), and one answer in ten is just tapped without thinking.

    python3 scripts/sim_pet_interval.py
"""
import random

START, STEP, LOW, HIGH = 15, 5, 10, 45
SWING, CARELESS = 8, 0.10
RUNS = 20000


def guess(usual, rounds):
    ask, asked = START, []
    for _ in range(rounds):
        asked.append(ask)
        tired = random.gauss(usual, SWING) <= ask
        if random.random() < CARELESS:
            tired = random.random() < 0.5
        ask = min(HIGH, max(LOW, ask + (-STEP if tired else STEP)))
    half = asked[rounds // 2:]
    return sum(half) / len(half)


def main():
    random.seed(1)
    print("usual time   average guess (typical miss), minutes")
    print("             after 8 rounds   after 16 rounds   after 24 rounds")
    for usual in (15, 20, 25, 30, 35, 40):
        cells = []
        for rounds in (8, 16, 24):
            g = [guess(usual, rounds) for _ in range(RUNS)]
            cells.append(f"{sum(g) / RUNS:8.0f} ({sum(abs(x - usual) for x in g) / RUNS:.0f})")
        print(f"{usual:7d}   " + "      ".join(cells))


if __name__ == "__main__":
    main()
