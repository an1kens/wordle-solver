// Information-theory Wordle solver, in the browser.
//
// A port of solver.py: every guess is scored by the Shannon entropy (bits)
// of the colour patterns it would produce across the words still possible,
// and the solver plays the guess that is expected to tell it the most.
//
// Patterns are base-3 integers (0–242): position k contributes colour * 3^k,
// with 0 = grey, 1 = yellow, 2 = green.

export const GREY = 0;
export const YELLOW = 1;
export const GREEN = 2;
export const N_PATTERNS = 243;
export const SOLVED = 242;
const POW3 = [1, 3, 9, 27, 81];

// Words are stored as one flat array of letter codes (0–25), 5 per word
export function encode(words) {
  const out = new Uint8Array(words.length * 5);
  for (let i = 0; i < words.length; i++) {
    for (let k = 0; k < 5; k++) out[i * 5 + k] = words[i].charCodeAt(k) - 97;
  }
  return out;
}

const counts = new Int8Array(26);

// Wordle feedback for guess G[g..g+5] against answer A[a..a+5]. Duplicate
// letters behave like the real game: greens first, then yellows use up the
// answer's remaining copies of each letter, left to right.
export function pattern(G, g, A, a) {
  let greens = 0;
  for (let k = 0; k < 5; k++) {
    if (G[g + k] === A[a + k]) greens |= 1 << k;
    else counts[A[a + k]]++;
  }
  let p = 0;
  for (let k = 0; k < 5; k++) {
    if (greens & (1 << k)) { p += 2 * POW3[k]; continue; }
    const c = G[g + k];
    if (counts[c] > 0) { p += POW3[k]; counts[c]--; }
  }
  for (let k = 0; k < 5; k++) counts[A[a + k]] = 0;
  return p;
}

export function patternOf(guess, answer) {
  return pattern(encode([guess]), 0, encode([answer]), 0);
}

export function colorsToPattern(colors) {
  return colors.reduce((p, c, k) => p + c * POW3[k], 0);
}

export function patternToColors(p) {
  const out = [];
  for (let k = 0; k < 5; k++) { out.push(p % 3); p = Math.floor(p / 3); }
  return out;
}

export class Solver {
  // answers: the classic list of possible solutions (the prior)
  // guesses: every word the game accepts (answers included)
  constructor(answers, guesses) {
    this.answers = answers;
    this.guesses = guesses;
    this.A = encode(answers);
    this.G = encode(guesses);
    this.guessIndex = new Map(guesses.map((w, i) => [w, i]));
    this.answerIndex = new Map(answers.map((w, i) => [w, i]));
    this.bins = new Uint16Array(N_PATTERNS);
  }

  // Words consistent with every (guess, pattern) so far. Searches the classic
  // answer list first; if nothing there fits (an answer outside that list),
  // widens to every accepted word.
  candidates(history) {
    const filter = (words, W) => {
      const out = [];
      const enc = history.map(([guess, p]) => [encode([guess]), p]);
      outer: for (let i = 0; i < words.length; i++) {
        for (const [g, p] of enc) if (pattern(g, 0, W, i * 5) !== p) continue outer;
        out.push(i);
      }
      return out;
    };
    const fromAnswers = filter(this.answers, this.A);
    if (fromAnswers.length || !history.length) {
      return { words: fromAnswers.map((i) => this.answers[i]), widened: false };
    }
    const fromAll = filter(this.guesses, this.G);
    return { words: fromAll.map((i) => this.guesses[i]), widened: true };
  }

  // Expected information (bits) of every accepted guess over `words`
  entropies(words) {
    const n = words.length;
    const C = encode(words);
    const out = new Float64Array(this.guesses.length);
    const bins = this.bins;
    const logN = Math.log2(n);
    for (let gi = 0; gi < this.guesses.length; gi++) {
      bins.fill(0);
      for (let j = 0; j < n; j++) bins[pattern(this.G, gi * 5, C, j * 5)]++;
      // H = log2(n) - (1/n) * sum(c * log2(c))
      let s = 0;
      for (let b = 0; b < N_PATTERNS; b++) {
        const c = bins[b];
        if (c > 1) s += c * Math.log2(c);
      }
      out[gi] = logN - s / n;
    }
    return out;
  }

  // Top guesses as [word, bits, couldBeAnswer]. Among equally informative
  // guesses, prefer one that could be the answer, so it might win outright.
  rank(words, top = 10) {
    const possible = new Set(words);
    const ent = this.entropies(words);
    const order = Array.from(ent.keys());
    const score = (i) => ent[i] + (possible.has(this.guesses[i]) ? 1e-6 / words.length : 0);
    order.sort((a, b) => score(b) - score(a) || a - b);
    return order.slice(0, top).map((i) => [this.guesses[i], ent[i], possible.has(this.guesses[i])]);
  }

  best(words, ranked) {
    // With one or two left, just guess one of them
    if (words.length <= 2) return words[0];
    return (ranked || this.rank(words, 1))[0][0];
  }
}
