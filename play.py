"""Interactive Wordle solver.

Run it, type the word the solver suggests into the real Wordle, then report the
colors back. Feedback format (5 chars):
    g / 2 = green   (correct letter, correct spot)
    y / 1 = yellow  (correct letter, wrong spot)
    b / x / 0 / . = gray (letter not in word)

Example reply:  bygxg
"""

from __future__ import annotations

import argparse

from solver import WordleSolver, parse_feedback, pattern_to_string, GREEN

SOLVED = sum(GREEN * (3 ** i) for i in range(5))


def prompt_feedback() -> int | None:
    """Ask for color feedback until it parses. Returns None if user quits."""
    while True:
        reply = input("  Feedback (g/y/b, or 'q'): ").strip().lower()
        if reply in {"q", "quit", "exit"}:
            return None
        try:
            return parse_feedback(reply)
        except ValueError as e:
            print(f"  ! {e}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Interactive Wordle solver.")
    ap.add_argument("--first", default=None,
                    help="Override the opening guess (default: solver picks).")
    ap.add_argument("--top", type=int, default=8,
                    help="How many candidate guesses to display each turn.")
    args = ap.parse_args()

    print("Loading word lists and computing pattern matrix...")
    solver = WordleSolver()

    print(f"\nReady. {solver.n_candidates()} possible answers.")
    print("Reply with colors: g=green, y=yellow, b=gray  (e.g. 'bygxg').")
    print("Type 'q' to quit.\n")

    for turn in range(1, 7):
        candidates = set(solver.candidates)
        if turn == 1 and args.first:
            guess = args.first.lower()
            print(f"[Turn {turn}] Opening guess: {guess.upper()}")
        else:
            ranked = solver.rank_guesses(top=args.top)
            guess = ranked[0][0]
            print(f"[Turn {turn}] {solver.n_candidates()} candidate(s) remain. "
                  f"Top suggestions:")
            for word, bits in ranked:
                tag = "  <- possible answer" if word in candidates else ""
                print(f"    {word.upper()}   {bits:5.2f} bits{tag}")
            print(f"  --> Guess:  {guess.upper()}")

        pattern = prompt_feedback()
        if pattern is None:
            print("Bye!")
            return

        print(f"  You entered: {pattern_to_string(pattern)}\n")
        if pattern == SOLVED:
            print(f"Solved in {turn} guess(es)! The word was {guess.upper()}.")
            return

        solver.update(guess, pattern)
        remaining = solver.n_candidates()
        if remaining == 0:
            print("No words match that feedback -- double-check the colors.")
            return
        if remaining == 1:
            print(f"The answer must be: {solver.candidates[0].upper()}")

    print("Out of turns.")


if __name__ == "__main__":
    main()
