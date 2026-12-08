"""Web server for the information-theory Wordle solver.

Open it in a browser, type the solver's suggested guess into the real Wordle,
then click each tile to mark it gray / yellow / green and submit. The solver
filters the remaining candidates and tells you the next best guess.

Run:
    python app.py                 # serves on http://0.0.0.0:5050
    python app.py --port 8000     # custom port
    python app.py --first crane   # force an opening guess
"""

from __future__ import annotations

import argparse
import socket
import threading

import numpy as np
from flask import Flask, jsonify, render_template, request

from solver import WordleSolver, get_pattern, GREEN

SOLVED_PATTERN = sum(GREEN * (3 ** i) for i in range(5))

app = Flask(__name__)

# Single shared game (intended for personal use on a local network).
_lock = threading.Lock()
_solver: WordleSolver | None = None
_first_guess: str | None = None
# Cache the (expensive) opening-turn ranking so resets are instant.
_opening_ranked: list[tuple[str, float]] | None = None


def get_solver() -> WordleSolver:
    global _solver
    if _solver is None:
        _solver = WordleSolver()
    return _solver


def _filter(solver: WordleSolver, guess: str, pattern: int) -> None:
    """Filter candidates by feedback, allowing guesses outside the word list."""
    gi = solver.guess_index.get(guess)
    if gi is not None:
        solver.update(guess, pattern)
        return
    mask = np.zeros_like(solver.candidate_mask)
    for idx in np.flatnonzero(solver.candidate_mask):
        if get_pattern(guess, solver.answers[idx]) == pattern:
            mask[idx] = True
    solver.candidate_mask = mask
    solver.history.append((guess, pattern))


def _ranked(solver: WordleSolver, top: int = 10) -> list[tuple[str, float]]:
    global _opening_ranked
    is_opening = not solver.history
    if is_opening and _first_guess is None and _opening_ranked is not None:
        return _opening_ranked[:top]
    ranked = solver.rank_guesses(top=max(top, 10))
    if is_opening and _first_guess is None:
        _opening_ranked = ranked
    return ranked[:top]


def _state(solver: WordleSolver) -> dict:
    candidates = set(solver.candidates)
    if not solver.history and _first_guess:
        suggestion = _first_guess
        suggestions = [{"word": _first_guess.upper(), "bits": None,
                        "possible": _first_guess in candidates}]
    else:
        ranked = _ranked(solver, top=10)
        suggestion = ranked[0][0]
        suggestions = [
            {"word": w.upper(), "bits": round(b, 2), "possible": w in candidates}
            for w, b in ranked
        ]
    n = solver.n_candidates()
    return {
        "turn": len(solver.history) + 1,
        "suggestion": suggestion.upper(),
        "suggestions": suggestions,
        "remaining": n,
        "sample": [w.upper() for w in solver.candidates[:30]],
        "history": [{"guess": g.upper(), "pattern": _pattern_colors(p)}
                    for g, p in solver.history],
    }


def _pattern_colors(pattern: int) -> list[int]:
    colors = []
    for _ in range(5):
        colors.append(pattern % 3)
        pattern //= 3
    return colors


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/reset", methods=["POST"])
def api_reset():
    with _lock:
        solver = get_solver()
        solver.reset()
        return jsonify(_state(solver))


@app.route("/api/submit", methods=["POST"])
def api_submit():
    data = request.get_json(force=True)
    guess = str(data.get("guess", "")).strip().lower()
    colors = data.get("pattern", [])
    if len(guess) != 5 or not guess.isalpha():
        return jsonify({"error": "Guess must be 5 letters."}), 400
    if len(colors) != 5 or any(c not in (0, 1, 2) for c in colors):
        return jsonify({"error": "Pattern must be 5 values of 0/1/2."}), 400

    pattern = sum(int(c) * (3 ** i) for i, c in enumerate(colors))

    with _lock:
        solver = get_solver()
        if pattern == SOLVED_PATTERN:
            return jsonify({"solved": True, "word": guess.upper(),
                            "turn": len(solver.history) + 1})
        saved_mask = solver.candidate_mask.copy()
        saved_history = list(solver.history)
        _filter(solver, guess, pattern)
        if solver.n_candidates() == 0:
            # Undo the impossible feedback so a mis-tapped tile is easy to fix
            solver.candidate_mask = saved_mask
            solver.history = saved_history
            return jsonify({"error": "No words match that feedback. "
                                     "Check the colors and try again."}), 409
        state = _state(solver)
        state["solved"] = False
        return jsonify(state)


def _lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


def main() -> None:
    global _first_guess
    ap = argparse.ArgumentParser(description="Wordle solver web server.")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=5050)
    ap.add_argument("--first", default=None, help="Force the opening guess.")
    args = ap.parse_args()
    _first_guess = args.first.lower() if args.first else None

    print("Loading word lists and pattern matrix...")
    get_solver()
    ip = _lan_ip()
    print("\nWordle solver is running. Open it from any device on your network:")
    print(f"   On this machine : http://localhost:{args.port}")
    print(f"   On your network : http://{ip}:{args.port}\n")
    app.run(host=args.host, port=args.port, debug=False, threaded=True)


if __name__ == "__main__":
    main()
