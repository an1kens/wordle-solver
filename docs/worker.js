// Runs the solver off the main thread so the page stays smooth while it
// scores ~13,000 guesses.
import { Solver } from './solver.js?v=202612090407';

let solver = null;
let opening = null;

async function load() {
  const words = async (f) => (await (await fetch(f)).text())
    .split('\n').map((w) => w.trim().toLowerCase()).filter((w) => /^[a-z]{5}$/.test(w));
  const [answers, allowed, open] = await Promise.all([
    words('data/answers.txt?v=202612090407'),
    words('data/allowed.txt?v=202612090407'),
    fetch('data/opening.json?v=202612090407').then((r) => r.json()),
  ]);
  const guesses = [...new Set([...answers, ...allowed])].sort();
  solver = new Solver(answers, guesses);
  // The opening ranking over all 2,315 answers is precomputed (it's the
  // same for everyone and the slowest one to work out)
  opening = open.ranked.map(([w, bits]) => [w, bits, solver.answerIndex.has(w)]);
}

const ready = load();

self.onmessage = async ({ data }) => {
  await ready;
  const { id, history = [], top = 8 } = data;
  if (data.type === 'words') {
    self.postMessage({ id, answers: solver.answers, guesses: solver.guesses });
    return;
  }
  const { words, widened } = solver.candidates(history);
  let ranked = [];
  if (words.length) ranked = history.length ? solver.rank(words, top) : opening.slice(0, top);
  self.postMessage({
    id,
    count: words.length,
    words: words.slice(0, 60),
    widened,
    ranked,
    best: words.length ? solver.best(words, ranked) : null,
  });
};
