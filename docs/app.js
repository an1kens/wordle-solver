import { patternOf, patternToColors, colorsToPattern, SOLVED } from './solver.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');
const FULL_BITS = Math.log2(2315);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── Worker plumbing ──
const worker = new Worker('worker.js', { type: 'module' });
let nextId = 0;
const pending = new Map();
worker.onmessage = ({ data }) => { pending.get(data.id)?.(data); pending.delete(data.id); };
const ask = (msg) => new Promise((resolve) => {
  const id = ++nextId;
  pending.set(id, resolve);
  worker.postMessage({ ...msg, id });
});

let answers = [];
let answerSet = new Set();
let guessSet = new Set();

// ── Small renderers ──
function tilesHTML(word, colors, flip = false) {
  return [...word].map((ch, i) => {
    const delay = flip ? ` style="animation-delay:${i * 110}ms"` : '';
    return `<span class="tile c${colors[i]}${flip ? ' flip' : ''}"${delay}>${ch}</span>`;
  }).join('');
}

function rankedHTML(ranked, played) {
  return ranked.map(([w, bits, possible], i) => `
    <li class="${w === played ? 'played' : ''}" data-word="${w}">
      <span class="n">${i + 1}</span>
      <span class="w">${w}${possible ? '<span class="star" title="Could be the answer">★</span>' : ''}</span>
      <span class="b">${bits.toFixed(2)} bits</span>
    </li>`).join('');
}

function chipsHTML(words, count) {
  const more = count - words.length;
  return words.map((w) => `<span class="chip">${w}</span>`).join('')
    + (more > 0 ? `<span class="chip more">+${fmt(more)} more</span>` : '');
}

function expectedBits(st, guess) {
  const hit = st.ranked.find(([w]) => w === guess);
  if (hit) return hit[1];
  return st.count === 2 ? 1 : 0;
}

// ── Tabs ──
const tabs = { watch: $('tab-watch'), help: $('tab-help') };
function showTab(name) {
  for (const [key, btn] of Object.entries(tabs)) {
    btn.setAttribute('aria-selected', String(key === name));
    $(key).hidden = key !== name;
  }
  history.replaceState(null, '', name === 'help' ? '#help' : location.pathname);
  if (name === 'help') Help.start();
}
tabs.watch.addEventListener('click', () => showTab('watch'));
tabs.help.addEventListener('click', () => showTab('help'));

// ── Watch it solve ──
const Watch = (() => {
  const board = $('watch-board');
  const result = $('watch-result');
  const note = $('secret-note');
  const input = $('secret-input');
  let run = 0;
  let turns = [];
  let selected = -1;

  function select(i) {
    selected = i;
    board.querySelectorAll('.row').forEach((r, j) => r.classList.toggle('selected', j === i));
    const t = turns[i];
    if (!t) return;
    const { st, guess } = t;
    $('why-title').textContent = `Turn ${i + 1} — why ${guess.toUpperCase()}?`;
    let sub;
    if (st.count === 1) sub = 'Only one word was left, so it played it.';
    else if (st.count === 2) sub = 'With two words left, it just guesses one of them: right, or the other one next.';
    else {
      sub = `${fmt(st.count)} words could still be the answer. It scored all 12,972 accepted words by the information their colours are expected to give, and played the top one:`;
    }
    $('why-sub').textContent = sub;
    $('why-ranked').innerHTML = st.count > 2 ? rankedHTML(st.ranked, guess) : '';
    $('why-words-title').textContent = `Still possible before this guess (${fmt(st.count)})`;
    $('why-words').innerHTML = chipsHTML(st.words, st.count);
  }

  function addRow(i, guess, colors, before, after, exp) {
    const li = document.createElement('li');
    li.className = 'row';
    li.tabIndex = 0;
    const solved = after === 0;
    const actual = solved ? Math.log2(before) : Math.log2(before / after);
    const left = solved ? 0 : Math.log2(after) / FULL_BITS;
    li.innerHTML = `
      <div class="row-tiles">${tilesHTML(guess, colors, !reducedMotion)}</div>
      <div class="row-meta">
        <div class="row-count">${fmt(before)} → <strong>${solved ? 'solved' : fmt(after)}</strong>${solved ? '' : ` word${after === 1 ? '' : 's'}`}</div>
        <div class="row-bits">${exp.toFixed(2)} expected · <span class="actual">${actual.toFixed(2)} actual</span> bits</div>
        <div class="meter" title="Uncertainty left"><span style="width:${Math.min(1, Math.log2(before) / FULL_BITS) * 100}%"></span></div>
      </div>`;
    li.addEventListener('click', () => select(i));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(i); } });
    board.appendChild(li);
    // Let the bar shrink to what's left after the guess
    requestAnimationFrame(() => requestAnimationFrame(() => {
      li.querySelector('.meter span').style.width = `${Math.min(1, left) * 100}%`;
    }));
  }

  async function solve(secret) {
    const id = ++run;
    turns = [];
    board.innerHTML = '';
    result.textContent = '';
    result.className = 'result';
    const history = [];
    let st = await ask({ history, top: 8 });
    let widened = false;
    for (let i = 0; i < 10; i++) {
      if (id !== run) return;
      const guess = st.best;
      const p = patternOf(guess, secret);
      const exp = expectedBits(st, guess);
      turns.push({ st, guess });
      history.push([guess, p]);
      const next = p === SOLVED ? null : await ask({ history, top: 8 });
      if (id !== run) return;
      addRow(i, guess, patternToColors(p), st.count, next ? next.count : 0, exp);
      select(i);
      widened ||= !!next?.widened;
      if (!next) break;
      st = next;
      await sleep(reducedMotion ? 250 : 1100);
    }
    if (id !== run) return;
    const n = turns.length;
    result.textContent = `Solved ${secret.toUpperCase()} in ${n} guess${n === 1 ? '' : 'es'}.`
      + (widened ? ' (It isn’t one of the classic answers, so the solver widened its search to every accepted word.)' : '');
  }

  function submit(word) {
    word = word.trim().toLowerCase();
    note.className = 'note';
    if (!/^[a-z]{5}$/.test(word)) { note.className = 'note error'; note.textContent = 'Type a five-letter word.'; return; }
    if (!guessSet.has(word)) { note.className = 'note error'; note.textContent = `${word.toUpperCase()} isn’t in Wordle’s word list.`; return; }
    note.textContent = answerSet.has(word) ? '' : `${word.toUpperCase()} is a valid guess but not one of the classic answers, so this may take longer.`;
    input.value = word.toUpperCase();
    solve(word);
  }

  function random() {
    submit(answers[Math.floor(Math.random() * answers.length)]);
  }

  $('secret-form').addEventListener('submit', (e) => { e.preventDefault(); submit(input.value); });
  $('random-btn').addEventListener('click', random);
  input.addEventListener('input', () => { input.value = input.value.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 5); });

  return { random };
})();

// ── Help me solve ──
const Help = (() => {
  const KEY = 'wordle-helper';
  const input = $('help-input');
  const tilesEl = $('help-tiles');
  const note = $('help-note');
  const submitBtn = $('help-submit');
  let history = [];
  let colors = [0, 0, 0, 0, 0];
  let solved = false;
  let started = false;
  let busy = false;

  const today = () => new Date().toDateString();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ day: today(), history, solved })); } catch (_) {}
  }
  function restore() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s && s.day === today()) { history = s.history || []; solved = !!s.solved; }
    } catch (_) {}
  }

  function setNote(text, cls = '') { note.textContent = text; note.className = `note ${cls}`; }

  function renderTiles() {
    const word = input.value.padEnd(5, ' ');
    tilesEl.innerHTML = [...word].map((ch, i) =>
      `<button type="button" class="tile c${colors[i]}" data-i="${i}" aria-label="Letter ${i + 1}: ${['grey', 'yellow', 'green'][colors[i]]}">${ch.trim()}</button>`).join('');
  }

  function renderBoard() {
    $('help-board').innerHTML = history.map(([g, p]) =>
      `<li class="row"><div class="row-tiles">${tilesHTML(g, patternToColors(p))}</div></li>`).join('');
  }

  function apply(st) {
    $('help-turn').textContent = history.length + 1;
    const best = st.best || '';
    const possible = st.ranked.find(([w]) => w === best)?.[2] || (st.count <= 2);
    $('help-suggest').innerHTML = solved ? 'Solved!' : `${best.toUpperCase()}${possible ? '<span class="star">could be it</span>' : ''}`;
    if (!solved) input.value = best.toUpperCase();
    colors = [0, 0, 0, 0, 0];
    renderTiles();
    renderBoard();
    $('help-count').textContent = solved ? ''
      : `${fmt(st.count)} word${st.count === 1 ? '' : 's'} could still be the answer.`
        + (st.widened ? ' (None of the classic answers fit, so it’s searching every accepted word.)' : '');
    $('help-ranked').innerHTML = solved || st.count <= 2 ? '' : rankedHTML(st.ranked, null);
    $('help-words-title').textContent = solved ? '' : `Still possible (${fmt(st.count)})`;
    $('help-words').innerHTML = solved ? '' : chipsHTML(st.words, st.count);
    submitBtn.disabled = solved;
    $('help-undo').disabled = !history.length;
  }

  async function refresh() {
    busy = true;
    const st = await ask({ history, top: 10 });
    busy = false;
    apply(st);
  }

  async function submit() {
    if (busy || solved) return;
    const guess = input.value.trim().toLowerCase();
    if (!/^[a-z]{5}$/.test(guess)) { setNote('The word needs five letters.', 'error'); return; }
    const p = colorsToPattern(colors);
    const trial = [...history, [guess, p]];
    busy = true;
    submitBtn.disabled = true;
    const st = await ask({ history: trial, top: 10 });
    busy = false;
    submitBtn.disabled = false;
    if (p !== SOLVED && st.count === 0) {
      // Don't apply impossible colours: nothing changes, so it's easy to fix
      setNote('No word fits those colours. Check the tiles and try again.', 'error');
      return;
    }
    history = trial;
    solved = p === SOLVED;
    save();
    setNote(solved ? `Solved in ${history.length} guess${history.length === 1 ? '' : 'es'}!` : '', solved ? 'win' : '');
    apply(st);
  }

  tilesEl.addEventListener('click', (e) => {
    const t = e.target.closest('.tile');
    if (!t || solved) return;
    const i = +t.dataset.i;
    colors[i] = (colors[i] + 1) % 3;
    renderTiles();
    tilesEl.querySelector(`[data-i="${i}"]`).focus();
  });
  input.addEventListener('input', () => {
    input.value = input.value.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 5);
    renderTiles();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  submitBtn.addEventListener('click', submit);
  $('help-undo').addEventListener('click', () => {
    history.pop(); solved = false; save(); setNote(''); refresh();
  });
  $('help-reset').addEventListener('click', () => {
    history = []; solved = false; save(); setNote(''); refresh();
  });
  $('help-ranked').addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li || solved) return;
    input.value = li.dataset.word.toUpperCase();
    renderTiles();
  });

  function start() {
    if (started) return;
    started = true;
    restore();
    if (solved) setNote(`Solved in ${history.length} guess${history.length === 1 ? '' : 'es'}!`, 'win');
    refresh();
  }

  return { start };
})();

// ── Start ──
(async () => {
  const lists = await ask({ type: 'words' });
  answers = lists.answers;
  answerSet = new Set(lists.answers);
  guessSet = new Set(lists.guesses);
  if (location.hash === '#help') showTab('help');
  else Watch.random();
})();
