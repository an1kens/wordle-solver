import { patternOf, patternToColors, colorsToPattern, SOLVED } from './solver.js?v=202612090407';

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ROWS = 6;
const CELLS = 12; // log2(2,315) ≈ 11.2 bits of uncertainty at the start

// ── Worker plumbing ──
const worker = new Worker('worker.js?v=202612090407', { type: 'module' });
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
function tilesHTML(word = '', colors = [], { flip = false } = {}) {
  let html = '';
  for (let i = 0; i < 5; i++) {
    const ch = word[i] || '';
    const c = colors[i];
    const cls = ['tile'];
    if (c >= 0) cls.push(`c${c}`);
    else if (ch) cls.push('typed');
    if (flip && c >= 0) cls.push('flip');
    const style = flip ? ` style="animation-delay:${i * 160}ms"` : '';
    html += `<span class="${cls.join(' ')}"${style}>${ch}</span>`;
  }
  return `<div class="row-tiles">${html}</div>`;
}

function cellsHTML(bitsLeft) {
  const on = Math.max(0, Math.min(CELLS, Math.round(bitsLeft)));
  return `<span class="cells" title="${bitsLeft.toFixed(1)} bits of uncertainty left">${'<i class="on"></i>'.repeat(on)}${'<i></i>'.repeat(CELLS - on)}</span>`;
}

function rankedHTML(ranked, played) {
  return ranked.map(([w, bits, possible], i) => `
    <li class="${w === played ? 'played' : ''}" data-word="${w}">
      <span class="n">${i + 1}</span>
      <span class="w">${w}${possible ? '<span class="mark" title="Could be the answer"></span>' : ''}</span>
      <span class="b">${bits.toFixed(2)} bits</span>
    </li>`).join('');
}
const rankedLegend = '<p class="ranked-legend"><span class="mark"></span> could be the answer</p>';

function wordsHTML(words, count) {
  const more = count - words.length;
  return words.map((w) => `<span>${w}</span>`).join('')
    + (more > 0 ? `<span class="more">and ${fmt(more)} more</span>` : '');
}

function expectedBits(st, guess) {
  const hit = st.ranked.find(([w]) => w === guess);
  if (hit) return hit[1];
  return st.count === 2 ? 1 : 0;
}

// ── Tabs ──
const tabs = { watch: $('tab-watch'), help: $('tab-help') };
let activeTab = 'watch';
function showTab(name) {
  activeTab = name;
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

  function emptyBoard() {
    board.innerHTML = Array.from({ length: ROWS }, () =>
      `<li class="row">${tilesHTML()}<div class="row-meta"></div></li>`).join('');
  }

  function select(i) {
    board.querySelectorAll('.row').forEach((r, j) => r.classList.toggle('selected', j === i));
    const t = turns[i];
    if (!t) return;
    const { st, guess } = t;
    $('why-title').textContent = `Guess ${i + 1}: why ${guess.toUpperCase()}?`;
    let sub;
    if (st.count === 1) sub = 'Only one word was left, so it played it.';
    else if (st.count === 2) sub = 'With two words left, it just guesses one: either it’s right, or the other one is.';
    else sub = `${fmt(st.count)} words could still be the answer. It scored all 12,972 accepted words by the information their colours should give, and played the top one.`;
    $('why-sub').textContent = sub;
    $('why-ranked').innerHTML = st.count > 2 ? rankedHTML(st.ranked, guess) : '';
    $('why-ranked').insertAdjacentHTML('afterend', '');
    document.querySelector('#why .ranked-legend')?.remove();
    if (st.count > 2 && st.ranked.some((r) => r[2])) $('why-ranked').insertAdjacentHTML('afterend', rankedLegend);
    $('why-words-title').textContent = `Still possible before this guess (${fmt(st.count)})`;
    $('why-words').innerHTML = wordsHTML(st.words, st.count);
  }

  function fillRow(i, guess, colors, before, after, exp) {
    let li = board.children[i];
    if (!li) { li = document.createElement('li'); board.appendChild(li); }
    li.className = 'row filled';
    li.tabIndex = 0;
    const solved = after === 0;
    const got = solved ? Math.log2(before) : Math.log2(before / after);
    li.innerHTML = `
      ${tilesHTML(guess, colors, { flip: !reducedMotion })}
      <div class="row-meta">
        <div class="row-count">${fmt(before)} → <strong>${solved ? 'solved' : fmt(after)}</strong></div>
        <div class="row-bits"><b>${exp.toFixed(2)}</b> expected · <b>${got.toFixed(2)}</b> got</div>
        ${cellsHTML(solved ? 0 : Math.log2(after))}
      </div>`;
    li.onclick = () => select(i);
    li.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(i); } };
  }

  async function solve(secret) {
    const id = ++run;
    turns = [];
    emptyBoard();
    result.textContent = '';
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
      fillRow(i, guess, patternToColors(p), st.count, next ? next.count : 0, exp);
      select(i);
      widened ||= !!next?.widened;
      if (!next) break;
      st = next;
      await sleep(reducedMotion ? 300 : 1500);
    }
    if (id !== run) return;
    const n = turns.length;
    const word = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'][n] || String(n);
    result.textContent = `${word} guess${n === 1 ? '' : 'es'}: solved ${secret.toUpperCase()}.`
      + (widened ? ' It isn’t one of the classic answers, so the solver widened its search to every accepted word.' : '');
  }

  function submit(word) {
    word = word.trim().toLowerCase();
    note.className = 'note';
    if (!/^[a-z]{5}$/.test(word)) { note.className = 'note error'; note.textContent = 'Type a five-letter word.'; return; }
    if (!guessSet.has(word)) { note.className = 'note error'; note.textContent = `${word.toUpperCase()} isn’t in Wordle’s word list.`; return; }
    note.textContent = answerSet.has(word) ? '' : `${word.toUpperCase()} is a valid guess but not one of the classic answers.`;
    input.value = word.toUpperCase();
    solve(word);
  }

  $('secret-form').addEventListener('submit', (e) => { e.preventDefault(); submit(input.value); });
  $('random-btn').addEventListener('click', () => submit(answers[Math.floor(Math.random() * answers.length)]));
  input.addEventListener('input', () => { input.value = input.value.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 5); });
  emptyBoard();

  return { random: () => $('random-btn').click() };
})();

// ── Help me solve: a board you type into, and colour by tapping ──
const Help = (() => {
  const KEY = 'wordle-helper';
  const board = $('help-board');
  const note = $('help-note');
  const kb = $('keyboard');
  let history = [];
  let letters = '';
  let colors = [-1, -1, -1, -1, -1];
  let solved = false;
  let started = false;
  let busy = false;
  let st = null;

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

  function renderBoard(popIndex = -1) {
    const rows = [];
    for (const [g, p] of history) rows.push(`<li class="row">${tilesHTML(g, patternToColors(p))}</li>`);
    if (!solved) rows.push(`<li class="row active">${tilesHTML(letters, colors)}</li>`);
    while (rows.length < ROWS) rows.push(`<li class="row">${tilesHTML()}</li>`);
    board.innerHTML = rows.join('');
    if (popIndex >= 0 && !reducedMotion) board.querySelector('.active')?.children[0].children[popIndex]?.classList.add('pop');
  }

  // Best colour seen for each letter so far, for the keyboard
  function letterStates() {
    const best = {};
    for (const [g, p] of history) {
      patternToColors(p).forEach((c, i) => { best[g[i]] = Math.max(best[g[i]] ?? -1, c); });
    }
    return best;
  }

  function renderKeyboard() {
    const states = letterStates();
    const key = (k) => `<button type="button" class="key${states[k] >= 0 ? ` c${states[k]}` : ''}" data-key="${k}">${k}</button>`;
    kb.innerHTML = [
      'qwertyuiop'.split('').map(key).join(''),
      '<span class="spacer"></span>' + 'asdfghjkl'.split('').map(key).join('') + '<span class="spacer"></span>',
      '<button type="button" class="key wide" data-key="enter">Enter</button>'
        + 'zxcvbnm'.split('').map(key).join('')
        + '<button type="button" class="key wide" data-key="back" aria-label="Delete">⌫</button>',
    ].map((r) => `<div class="kb-row">${r}</div>`).join('');
  }

  function renderPrompt() {
    const p = $('help-prompt');
    if (solved) { p.innerHTML = `Solved in ${history.length}. Nicely done.`; return; }
    if (!st) { p.textContent = 'Thinking…'; return; }
    const best = st.best.toUpperCase();
    const hit = st.ranked.find(([w]) => w === st.best);
    const n = history.length + 1;
    if (st.count === 1) p.innerHTML = `Guess ${n}: it has to be <b>${best}</b>.`;
    else if (st.count === 2) p.innerHTML = `Guess ${n}: two left. Try <b>${best}</b>.`;
    else p.innerHTML = `Guess ${n}: the solver suggests <b>${best}</b>${hit ? `, worth ${hit[1].toFixed(2)} bits` : ''}.`;
  }

  function renderSide() {
    $('help-count').textContent = solved ? '' : st
      ? `${fmt(st.count)} word${st.count === 1 ? '' : 's'} could still be the answer. Click one to play it instead.`
        + (st.widened ? ' None of the classic answers fit, so this searches every accepted word.' : '')
      : '';
    const show = !solved && st && st.count > 2;
    $('help-ranked').innerHTML = show ? rankedHTML(st.ranked, null) : '';
    document.querySelector('#help .ranked-legend')?.remove();
    if (show && st.ranked.some((r) => r[2])) $('help-ranked').insertAdjacentHTML('afterend', rankedLegend);
    $('help-words-title').textContent = solved || !st ? '' : `Still possible (${fmt(st.count)})`;
    $('help-words').innerHTML = solved || !st ? '' : wordsHTML(st.words, st.count);
  }

  function render() {
    renderPrompt();
    renderBoard();
    renderKeyboard();
    renderSide();
    $('help-undo').disabled = !history.length;
  }

  function apply(state) {
    st = state;
    letters = solved ? '' : st.best;
    colors = [-1, -1, -1, -1, -1];
    render();
  }

  async function refresh() {
    busy = true;
    st = null;
    renderPrompt();
    const state = await ask({ history, top: 10 });
    busy = false;
    apply(state);
  }

  function shake() {
    const row = board.querySelector('.active');
    if (!row || reducedMotion) return;
    row.classList.remove('shake');
    void row.offsetWidth;
    row.classList.add('shake');
  }

  async function submit() {
    if (busy || solved) return;
    if (letters.length < 5) { setNote('Not enough letters.', 'error'); shake(); return; }
    const guess = letters.toLowerCase();
    const p = colorsToPattern(colors.map((c) => Math.max(c, 0)));
    const trial = [...history, [guess, p]];
    busy = true;
    const state = await ask({ history: trial, top: 10 });
    busy = false;
    if (p !== SOLVED && state.count === 0) {
      // Impossible colours change nothing, so a mis-tap is easy to fix
      setNote('No word fits those colours. Check the tiles.', 'error');
      shake();
      return;
    }
    history = trial;
    solved = p === SOLVED;
    save();
    setNote('');
    apply(state);
  }

  function type(k) {
    if (solved || busy) return;
    if (k === 'enter') { submit(); return; }
    setNote('');
    if (k === 'back') {
      if (!letters.length) return;
      letters = letters.slice(0, -1);
      colors[letters.length] = -1;
      renderBoard();
      return;
    }
    if (letters.length >= 5) return;
    letters += k;
    renderBoard(letters.length - 1);
  }

  board.addEventListener('click', (e) => {
    const tile = e.target.closest('.active .tile');
    if (!tile || solved) return;
    const i = [...tile.parentElement.children].indexOf(tile);
    if (!letters[i]) return;
    colors[i] = colors[i] < 0 ? 0 : (colors[i] + 1) % 3;
    setNote('');
    renderBoard();
  });
  kb.addEventListener('click', (e) => {
    const k = e.target.closest('.key')?.dataset.key;
    if (k) { type(k); e.target.closest('.key').blur(); }
  });
  document.addEventListener('keydown', (e) => {
    if (activeTab !== 'help' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest('input, textarea')) return;
    if (e.key === 'Enter') {
      if (e.target.closest('button, summary, a')) return;
      e.preventDefault();
      type('enter');
    } else if (e.key === 'Backspace') { e.preventDefault(); type('back'); }
    else if (/^[a-z]$/i.test(e.key)) type(e.key.toLowerCase());
  });
  $('help-undo').addEventListener('click', () => {
    history.pop(); solved = false; save(); setNote(''); refresh();
  });
  $('help-reset').addEventListener('click', () => {
    history = []; solved = false; save(); setNote(''); refresh();
  });
  $('help-ranked').addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li || solved) return;
    letters = li.dataset.word;
    colors = [-1, -1, -1, -1, -1];
    renderBoard();
  });

  function start() {
    if (started) return;
    started = true;
    restore();
    render();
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
