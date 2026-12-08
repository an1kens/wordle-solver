# Wordle Solver (Information Theory)

A Wordle solver built on the **information-theory / entropy** strategy from
3Blue1Brown's video [*Solving Wordle using information theory*](https://youtu.be/v68zYyaEmEA).

At every turn the solver scores each allowed guess by the **expected information
(Shannon entropy, in bits)** of its feedback-pattern distribution over the words
that are still possible, then plays the guess that, on average, eliminates the
most uncertainty.

## Web version

`docs/` is a static, in-browser version (served by GitHub Pages), with two modes:

- **Watch it solve**: pick any word and watch the solver play it, turn by turn,
  with the bits it expected from each guess, the bits it actually got, and how
  the list of possible answers shrinks. Click a row to see the guesses it
  weighed up at that turn.
- **Help me solve**: type the suggestion into Wordle, tap the tiles to match the
  colours, and get the next best guess. Impossible colours are rejected instead
  of breaking the game; there's Undo, and today's game survives a reload.

`docs/solver.js` is a JavaScript port of `solver.py`. It runs in a Web Worker and
computes patterns on the fly (no 30 MB matrix); only the opening ranking is
precomputed (`docs/data/opening.json`). If no classic answer fits the colours,
it widens the search to every accepted word.

Run it locally with any static server:

```bash
python3 -m http.server 8092 --directory docs
```

Before releasing a change to the site, run `python3 tools/bump-version.py`. It
stamps a fresh `?v=` on every asset link so visitors never get the new page with
an old cached script.

## The idea in one paragraph

A guess against the (unknown) secret produces one of `3^5 = 243` possible color
patterns. Given the set of words still consistent with everything seen so far,
each candidate guess induces a probability distribution over those 243 patterns.
A guess that splits the remaining words into many small, evenly-sized buckets is
highly informative; one that leaves most words in a single bucket teaches us
little. The Shannon entropy

```
E[information] = -Σ p(pattern) · log2 p(pattern)
```

measures exactly this expected information in bits. We pick the guess that
maximizes it (with a tiny tie-break favoring words that could be the answer so
we can win outright). Reducing the candidate count from `N` to `N / 2^bits`.

## Files

| File | Purpose |
|------|---------|
| `solver.py` | Core: feedback patterns, vectorized pattern matrix, entropy, `WordleSolver`. |
| `play.py` | Interactive solver — it suggests guesses, you type back the colors. |
| `benchmark.py` | Auto-solve a word or benchmark over the whole answer list. |
| `data/answers.txt` | The ~2,315 possible Wordle solutions (the prior). |
| `data/allowed.txt` | Extra accepted guess words. |
| `data/pattern_matrix.npy` | Cached guess×answer pattern matrix (auto-generated). |

## Setup

```bash
cd wordle-solver
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

The first run computes and caches the `~12,970 × 2,315` pattern matrix
(a few seconds); later runs load it instantly.

## Interactive use (solve today's Wordle)

```bash
python play.py
```

The solver prints its recommended guess. Type that word into Wordle, then report
the colors back using:

- `g` or `2` → 🟩 green (right letter, right spot)
- `y` or `1` → 🟨 yellow (right letter, wrong spot)
- `b`/`x`/`0`/`.` → ⬛ gray (letter not in the word)

Example session:

```
[Turn 1] 2315 candidate(s) remain. Top suggestions:
    SOARE    5.89 bits
    ...
  --> Guess:  SOARE
  Feedback (g/y/b, or 'q'): bbgyg
```

Want a specific opener? `python play.py --first crane`

## Benchmarking

```bash
# Show the full solving path for one answer
python benchmark.py --solve crane

# Benchmark on 300 random answers with a fixed opener (fast)
python benchmark.py --first soare -n 300

# Full benchmark over every possible answer
python benchmark.py --first soare
```

Measured performance with the `SOARE` opener over **all 2,315 answers**:
**100% solved within 6 guesses**, **average 3.46 guesses** per game.

```
2:    44
3:  1218
4:   989
5:    63
6:     1
```

## How the code works

1. **`get_pattern(guess, answer)`** computes Wordle feedback as a base-3 integer
   (0–242), correctly handling duplicate letters (greens first, then yellows
   consume remaining letter counts left-to-right) — exactly like real Wordle.
2. **`build_pattern_matrix`** precomputes the pattern for every
   `(guess, answer)` pair as a `uint8` matrix (vectorized with NumPy, cached to
   disk).
3. **`entropies_for_guesses`** uses the matrix to compute, for each guess, the
   entropy of its pattern distribution over the currently-possible answers.
4. **`WordleSolver.update`** filters the candidate answers to those whose pattern
   against the played guess matches the observed colors.

## Possible extensions

- Weight candidates by real-world word frequency (so likelier solutions get more
  prior probability), as the video does for its refined model.
- Two-step look-ahead for the opening move (maximize information over two turns).
- Hard-mode constraint (only guess words consistent with all clues).
