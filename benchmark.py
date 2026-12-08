"""Auto-solve and benchmark the Wordle solver.

Plays the solver against every possible answer (or a sample) and reports the
distribution of guess counts, average, and win rate.

Examples:
    python benchmark.py --solve crane         # show the solving path for a word
    python benchmark.py --first tares -n 300   # benchmark on 300 random answers
    python benchmark.py --first tares          # full benchmark (all answers)
"""

from __future__ import annotations

import argparse
import random
import time

import numpy as np

from solver import WordleSolver, get_pattern, pattern_to_string, GREEN

SOLVED = sum(GREEN * (3 ** i) for i in range(5))


def solve_one(solver: WordleSolver, answer: str, first_guess: str | None,
              max_turns: int = 6, verbose: bool = False) -> int:
    """Return the number of guesses used (>max_turns means failure)."""
    solver.reset()
    for turn in range(1, max_turns + 1):
        if turn == 1 and first_guess:
            guess = first_guess
        else:
            guess = solver.best_guess()
        pattern = get_pattern(guess, answer)
        if verbose:
            n = solver.n_candidates()
            print(f"  {turn}. {guess.upper()}  {pattern_to_string(pattern)}  "
                  f"({n} candidates before guess)")
        if pattern == SOLVED:
            return turn
        solver.update(guess, pattern)
        if solver.n_candidates() == 0:
            return max_turns + 1
    return max_turns + 1


def benchmark(solver: WordleSolver, first_guess: str | None, sample: int | None,
              seed: int = 0) -> None:
    answers = list(solver.answers)
    if sample is not None and sample < len(answers):
        random.seed(seed)
        answers = random.sample(answers, sample)

    counts: dict[int, int] = {}
    total = 0
    fails = []
    t0 = time.time()
    for idx, ans in enumerate(answers, 1):
        n = solve_one(solver, ans, first_guess)
        if n > 6:
            fails.append(ans)
        else:
            counts[n] = counts.get(n, 0) + 1
            total += n
        if idx % 200 == 0:
            print(f"  ...{idx}/{len(answers)} solved "
                  f"(elapsed {time.time() - t0:.1f}s)")

    played = len(answers)
    solved = played - len(fails)
    print("\n=== Benchmark results ===")
    print(f"Opening guess : {(first_guess or 'auto').upper()}")
    print(f"Games         : {played}")
    print(f"Solved (<=6)  : {solved} ({100 * solved / played:.2f}%)")
    if solved:
        print(f"Average guesses (solved): {total / solved:.4f}")
    print("Distribution:")
    for k in sorted(counts):
        bar = "#" * round(60 * counts[k] / played)
        print(f"  {k}: {counts[k]:5d}  {bar}")
    if fails:
        print(f"Failed ({len(fails)}): {', '.join(sorted(fails)[:20])}"
              + (" ..." if len(fails) > 20 else ""))
    print(f"Total time: {time.time() - t0:.1f}s")


def main() -> None:
    ap = argparse.ArgumentParser(description="Benchmark the Wordle solver.")
    ap.add_argument("--first", default=None,
                    help="Fixed opening guess (skips computing it each game).")
    ap.add_argument("--solve", default=None,
                    help="Show the solving path for a single answer word.")
    ap.add_argument("-n", "--sample", type=int, default=None,
                    help="Benchmark on a random sample of N answers.")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    print("Loading word lists and computing pattern matrix...")
    solver = WordleSolver()

    if args.solve:
        ans = args.solve.lower()
        print(f"\nSolving for answer: {ans.upper()}")
        n = solve_one(solver, ans, args.first, verbose=True)
        if n <= 6:
            print(f"Solved in {n} guesses.")
        else:
            print("Failed to solve within 6 guesses.")
        return

    benchmark(solver, args.first, args.sample, args.seed)


if __name__ == "__main__":
    main()
