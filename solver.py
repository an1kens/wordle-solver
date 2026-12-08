"""Information-theory Wordle solver.

Implements the entropy-maximization strategy popularized by 3Blue1Brown's
"Solving Wordle using information theory" (https://youtu.be/v68zYyaEmEA).

At each turn we choose the guess whose feedback pattern distribution (over the
words that are still possible) has the highest Shannon entropy -- i.e. the guess
expected to split the remaining candidates into the most even, most informative
buckets.
"""

from __future__ import annotations

import os
from functools import lru_cache

import numpy as np

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")

# Feedback pattern colors.
GRAY, YELLOW, GREEN = 0, 1, 2
N_PATTERNS = 3 ** 5  # 243 possible 5-letter colorings.


# --------------------------------------------------------------------------- #
# Word list loading
# --------------------------------------------------------------------------- #
def _load_words(filename: str) -> list[str]:
    path = os.path.join(DATA_DIR, filename)
    with open(path, "r", encoding="utf-8") as fh:
        return [w.strip().lower() for w in fh if len(w.strip()) == 5]


def load_word_lists() -> tuple[list[str], list[str]]:
    """Return (answers, all_guesses).

    `answers` is the set of possible solutions (the prior over the secret word).
    `all_guesses` is every word we are allowed to type (answers + extra allowed).
    """
    answers = _load_words("answers.txt")
    extra = _load_words("allowed.txt")
    all_guesses = sorted(set(answers) | set(extra))
    return answers, all_guesses


# --------------------------------------------------------------------------- #
# Feedback pattern computation
# --------------------------------------------------------------------------- #
def get_pattern(guess: str, answer: str) -> int:
    """Return the Wordle feedback for `guess` against `answer` as a base-3 int.

    Position k contributes color * 3**k where color is GRAY/YELLOW/GREEN.
    Duplicate letters are handled exactly like real Wordle: greens are matched
    first, then yellows consume remaining letter counts left-to-right.
    """
    colors = [GRAY] * 5
    # Count letters in the answer that are not already matched as green.
    counts: dict[str, int] = {}
    for g, a in zip(guess, answer):
        if g == a:
            continue
        counts[a] = counts.get(a, 0) + 1

    for i, (g, a) in enumerate(zip(guess, answer)):
        if g == a:
            colors[i] = GREEN
    for i, g in enumerate(guess):
        if colors[i] == GREEN:
            continue
        if counts.get(g, 0) > 0:
            colors[i] = YELLOW
            counts[g] -= 1

    return sum(c * (3 ** i) for i, c in enumerate(colors))


def pattern_to_string(pattern: int) -> str:
    """Render a base-3 pattern as colored squares for terminals."""
    symbols = {GRAY: "\u2b1b", YELLOW: "\U0001f7e8", GREEN: "\U0001f7e9"}
    out = []
    for _ in range(5):
        out.append(symbols[pattern % 3])
        pattern //= 3
    return "".join(out)


def parse_feedback(text: str) -> int:
    """Parse a user-typed feedback string into a base-3 pattern.

    Accepts characters: g/2 = green, y/1 = yellow, b/x/0/. = gray.
    Example: "bygxg" or "01202".
    """
    text = text.strip().lower()
    if len(text) != 5:
        raise ValueError("Feedback must be exactly 5 characters.")
    mapping = {
        "g": GREEN, "2": GREEN,
        "y": YELLOW, "1": YELLOW,
        "b": GRAY, "x": GRAY, "0": GRAY, ".": GRAY,
    }
    colors = []
    for ch in text:
        if ch not in mapping:
            raise ValueError(f"Invalid feedback character: {ch!r}")
        colors.append(mapping[ch])
    return sum(c * (3 ** i) for i, c in enumerate(colors))


# --------------------------------------------------------------------------- #
# Vectorized pattern matrix (guess x answer -> pattern)
# --------------------------------------------------------------------------- #
def _words_to_int_array(words: list[str]) -> np.ndarray:
    arr = np.frombuffer("".join(words).encode("ascii"), dtype=np.uint8)
    return (arr.reshape(len(words), 5) - ord("a")).astype(np.int8)


def _patterns_one_guess(g: np.ndarray, answers: np.ndarray) -> np.ndarray:
    """Patterns for a single guess `g` (shape (5,)) vs all `answers` (M, 5)."""
    m = answers.shape[0]
    result = np.zeros((m, 5), dtype=np.uint8)

    green = answers == g[None, :]
    result[green] = GREEN

    # Letter counts available for yellow matching (answer letters minus greens).
    counts = np.zeros((m, 26), dtype=np.int16)
    np.add.at(counts, (np.arange(m)[:, None], answers), 1)
    for k in range(5):
        gk = green[:, k]
        counts[gk, g[k]] -= 1

    for k in range(5):
        not_green = ~green[:, k]
        letter = g[k]
        avail = counts[:, letter] > 0
        yellow = not_green & avail
        result[yellow, k] = YELLOW
        counts[yellow, letter] -= 1

    powers = np.array([3 ** k for k in range(5)], dtype=np.int32)
    return (result.astype(np.int32) * powers[None, :]).sum(axis=1).astype(np.uint8)


def build_pattern_matrix(guesses: list[str], answers: list[str],
                         cache: bool = True) -> np.ndarray:
    """Return uint8 matrix P[i, j] = get_pattern(guesses[i], answers[j])."""
    cache_path = os.path.join(DATA_DIR, "pattern_matrix.npy")
    meta_path = os.path.join(DATA_DIR, "pattern_matrix.shape")
    expected_shape = (len(guesses), len(answers))
    if cache and os.path.exists(cache_path) and os.path.exists(meta_path):
        with open(meta_path) as fh:
            saved = tuple(int(x) for x in fh.read().split())
        if saved == expected_shape:
            return np.load(cache_path)

    g_arr = _words_to_int_array(guesses)
    a_arr = _words_to_int_array(answers)
    matrix = np.empty(expected_shape, dtype=np.uint8)
    for i in range(g_arr.shape[0]):
        matrix[i] = _patterns_one_guess(g_arr[i], a_arr)

    if cache:
        np.save(cache_path, matrix)
        with open(meta_path, "w") as fh:
            fh.write(f"{expected_shape[0]} {expected_shape[1]}")
    return matrix


# --------------------------------------------------------------------------- #
# Entropy / information
# --------------------------------------------------------------------------- #
def entropies_for_guesses(pattern_matrix: np.ndarray,
                          candidate_mask: np.ndarray) -> np.ndarray:
    """Expected information (bits) for every guess given remaining candidates.

    pattern_matrix : (n_guesses, n_answers) uint8
    candidate_mask : (n_answers,) bool   -- answers still possible
    Returns        : (n_guesses,) float  -- Shannon entropy of pattern dist.
    """
    sub = pattern_matrix[:, candidate_mask]  # (n_guesses, n_remaining)
    n = sub.shape[1]
    # Bincount of patterns per guess, vectorized via offset trick.
    n_guesses = sub.shape[0]
    offsets = (np.arange(n_guesses, dtype=np.int64) * N_PATTERNS)[:, None]
    flat = (sub.astype(np.int64) + offsets).ravel()
    counts = np.bincount(flat, minlength=n_guesses * N_PATTERNS)
    counts = counts.reshape(n_guesses, N_PATTERNS).astype(np.float64)
    probs = counts / n
    with np.errstate(divide="ignore", invalid="ignore"):
        logs = np.where(probs > 0, np.log2(probs), 0.0)
    return -(probs * logs).sum(axis=1)


# --------------------------------------------------------------------------- #
# Solver
# --------------------------------------------------------------------------- #
class WordleSolver:
    """Entropy-maximizing Wordle solver."""

    def __init__(self, answers: list[str] | None = None,
                 all_guesses: list[str] | None = None,
                 hard_mode: bool = False):
        if answers is None or all_guesses is None:
            answers, all_guesses = load_word_lists()
        self.answers = answers
        self.all_guesses = all_guesses
        self.hard_mode = hard_mode
        self.pattern_matrix = build_pattern_matrix(all_guesses, answers)
        self.guess_index = {w: i for i, w in enumerate(all_guesses)}
        self.reset()

    def reset(self) -> None:
        # Boolean mask over self.answers: which solutions remain possible.
        self.candidate_mask = np.ones(len(self.answers), dtype=bool)
        self.history: list[tuple[str, int]] = []

    @property
    def candidates(self) -> list[str]:
        return [self.answers[i] for i in np.flatnonzero(self.candidate_mask)]

    def n_candidates(self) -> int:
        return int(self.candidate_mask.sum())

    def rank_guesses(self, top: int = 10) -> list[tuple[str, float]]:
        """Return the `top` guesses by expected information (bits)."""
        ent = entropies_for_guesses(self.pattern_matrix, self.candidate_mask)
        cand_set = set(np.flatnonzero(self.candidate_mask).tolist())
        # Tiny bonus so that, among equally informative guesses, we prefer one
        # that could actually be the answer (lets us win on this turn).
        is_answer = np.zeros(len(self.all_guesses))
        for w in self.candidates:
            is_answer[self.guess_index[w]] = 1.0
        n = self.n_candidates()
        score = ent + (is_answer * (1.0 / n if n else 0.0)) * 1e-6
        order = np.argsort(-score)
        results = []
        for i in order[:top]:
            results.append((self.all_guesses[i], float(ent[i])))
        return results

    def best_guess(self) -> str:
        n = self.n_candidates()
        if n == 0:
            raise RuntimeError("No candidates remain -- inconsistent feedback?")
        if n <= 2:
            # With 1 or 2 left, just guess a possible answer.
            return self.candidates[0]
        return self.rank_guesses(top=1)[0][0]

    def update(self, guess: str, pattern: int) -> None:
        """Filter candidates to those consistent with observed `pattern`."""
        gi = self.guess_index.get(guess.lower())
        if gi is None:
            raise ValueError(f"Unknown guess word: {guess!r}")
        row = self.pattern_matrix[gi]  # (n_answers,) patterns vs this guess
        self.candidate_mask &= (row == pattern)
        self.history.append((guess.lower(), pattern))


@lru_cache(maxsize=1)
def get_default_solver() -> WordleSolver:
    return WordleSolver()
