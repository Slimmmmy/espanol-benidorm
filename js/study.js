import { registerFeature } from './app.js';
import { getAllWords, putWord, getSetting } from './db.js';
import { fsrsSchedule, intervalLabel } from './fsrs.js';
import { buildQueue } from './queue.js';
import { pickCardType, makeCloze, checkAnswer, checkExact, checkFix, checkNounAnswer, nounGender, bareNoun, withArticle, CARD_TYPES } from './exercises.js';
import { phraseOf, thinkSeconds, checkPhrase, suggestGrade } from './phrases.js';
import { conjugate, conjugationTable, checkForm, tenseById, PERSONS } from './verbs.js';
import { speak, canSpeak } from './tts.js';
import { recognizeOnce, canRecognize } from './asr.js';
import { escapeHtml } from './util.js';
import { recordStudyDay, dayKey } from './stats.js';
import { recordActivity } from './activity.js';
import { getLimits, refreshBadge } from './reminders.js';
import { icon } from './icons.js';

let queue = [];
let current = null;
let currentType = 'ru-es';
let held = 0;
let mode = 'mixed';
let busy = false;
let phrase = null; // фраза для карточки «Скажи фразу вслух»
let shownAt = 0;
let person = 0; // лицо для карточки глагола (выбирается при каждом показе)

const GRADE_BTNS = [
  { g: 'again', label: 'Не помню', cls: 'danger' },
  { g: 'hard', label: 'Трудно', cls: 'hard' },
  { g: 'good', label: 'Помню', cls: '' },
  { g: 'easy', label: 'Легко', cls: 'ok' },
];

function renderEmpty(container) {
  const more = held > 0
    ? `<p class="status">Дневной лимит выполнен. Ещё ${held} карточек ждут — можно продолжить, но лучше вернуться завтра.</p>
       <button id="study-more">Позаниматься ещё</button>`
    : '<p class="status">На сегодня всё повторено.<br>Новые слова — в «Словаре» и в «5 словах дня» на вкладке «Сегодня».</p>';
  container.innerHTML = `<h1>Повторение</h1>${more}${drillsLink()}`;
  const btn = container.querySelector('#study-more');
  if (btn) btn.onclick = () => loadQueue(container, true);
  refreshBadge(0);
}

function gradeRowHtml(suggest) {
  const now = Date.now();
  return `<div class="grade-row grade-4">${GRADE_BTNS.map((b) => {
    const label = intervalLabel(fsrsSchedule(current, b.g, now), now);
    const hl = suggest === b.g ? ' suggested' : '';
    const key = GRADE_BTNS.indexOf(b) + 1;
    return `<button class="${b.cls}${hl}" data-g="${b.g}" aria-label="${b.label}, следующий повтор через ${label}" aria-keyshortcuts="${key}">${b.label}<small>${label}</small></button>`;
  }).join('')}</div>`;
}

function drillsLink() {
  return `<a class="drills-link" href="#drills">${icon('grammar', 'ic ic-sm')}<span>Тренажёры: глаголы, ser/estar, por/para, род, ложные друзья</span>${icon('arrow', 'ic ic-sm')}</a>`;
}

// «Не могу говорить» выключает устные карточки до конца дня: в транспорте или на работе.
const MUTE_KEY = 'espanol-voice-off';
function isMuted() {
  try { return localStorage.getItem(MUTE_KEY) === dayKey(Date.now()); } catch (e) { return false; }
}
function setMuted(on) {
  try { if (on) localStorage.setItem(MUTE_KEY, dayKey(Date.now())); else localStorage.removeItem(MUTE_KEY); } catch (e) { /* необязательно */ }
}

const verbForm = (w) => conjugate(w.verb, w.tense, person);

// Испанское слово с цветным артиклем (el — бирюзовый, la — апельсиновый): род запоминается глазами.
export function nounHtml(w) {
  const e = escapeHtml;
  const g = nounGender(w);
  if (!g) return `<b>${e(w.es)}</b>`;
  return `<span class="art art-${g}">${g}</span> <b>${e(bareNoun(w.es))}</b>`;
}

function answerHtml(w, suggest, tokens) {
  const e = escapeHtml;
  if (w.kind === 'verb') {
    const t = tenseById(w.tense);
    return `
      <div class="study-es"><b>${e(verbForm(w))}</b></div>
      <div class="study-ru">${e(w.verb)} — ${e(w.ru)} · ${e(PERSONS[person])}</div>
      <table class="conj-table" lang="es"><caption>${e(t ? t.title : w.tense)}</caption>${conjugationTable(w.verb, w.tense).map((r, i) => `<tr${i === person ? ' class="cur"' : ''}><th>${e(r.person)}</th><td>${e(r.form)}</td></tr>`).join('')}</table>
      ${t ? `<div class="word-local">${e(t.hint)}</div>` : ''}
      <button id="study-say">${icon('sound', 'ic ic-sm')} Озвучить</button>
      ${gradeRowHtml(suggest)}`;
  }
  if (w.kind === 'fix') {
    return `
      <div class="fix-was"><s>${e(w.wrong)}</s></div>
      <div class="study-es fix-right"><b>${e(w.es)}</b></div>
      ${w.topic ? `<div class="study-ru">${e(w.topic)}</div>` : ''}
      <button id="study-say">${icon('sound', 'ic ic-sm')} Озвучить</button>
      ${gradeRowHtml(suggest)}`;
  }
  if (currentType === 'phrase') {
    return `
      <div class="study-es phrase-es" lang="es">${tokens ? tokens.map((t) => (t.ok ? e(t.w) : `<mark>${e(t.w)}</mark>`)).join(' ') : e(phrase.es)}</div>
      ${phrase.es === w.es ? '' : `<div class="study-ru"><span lang="es">${nounHtml(w)}</span> — ${e(w.ru)}</div>`}
      <div class="phrase-acts">
        <button id="study-say">${icon('sound', 'ic ic-sm')} Озвучить</button>
        <button id="study-repeat" class="ghost">${icon('mic', 'ic ic-sm')} Повторить</button>
      </div>
      <p id="study-repeat-status" class="status" role="status"></p>
      ${gradeRowHtml(suggest)}`;
  }
  const showEs = currentType !== 'es-ru'; // в карточке «Что это значит?» слово уже на лицевой стороне
  return `
    ${showEs ? `<div class="study-es">${nounHtml(w)}</div>` : ''}
    <div class="study-ru">${e(w.ru)}</div>
    ${w.example ? `<div class="word-ex">${e(w.example)}${w.exampleRu ? `<br><span class="muted">${e(w.exampleRu)}</span>` : ''}</div>` : ''}
    <button id="study-say">${icon('sound', 'ic ic-sm')} Озвучить</button>
    ${gradeRowHtml(suggest)}`;
}

function verdictHtml(result, said, note = '') {
  const e = escapeHtml;
  const label = { ok: 'Верно!', close: 'Почти — сравните с ответом', wrong: 'Не совсем' }[result];
  return `<div class="${result === 'ok' ? 'gr-ok' : 'gr-bad'}" role="status">${result === 'ok' ? icon('check', 'ic ic-sm') : ''}${label}</div>${note ? `<div class="word-local">${e(note)}</div>` : ''}${said ? `<div class="word-ex">Ваш ответ: «${e(said)}»</div>` : ''}`;
}

const SUGGEST = { ok: 'good', close: 'hard', wrong: 'again' };

function frontHtml(w, type) {
  const e = escapeHtml;
  switch (type) {
    case 'es-ru':
      return `<div class="study-front es" lang="es"><b>${e(w.es)}</b></div><button id="study-hear">${icon('sound', 'ic ic-sm')} Послушать</button>`;
    case 'listen':
      return `<div class="study-listen" role="img" aria-label="Слово звучит — угадайте на слух">${icon('listening')}</div><button id="study-hear">${icon('sound', 'ic ic-sm')} Прослушать ещё раз</button>`;
    case 'type':
      return `<div class="study-front"><b>${e(w.ru)}</b></div>
        <input id="study-input" type="text" placeholder="Напиши по-испански…" autocapitalize="off" autocomplete="off">
        <button id="study-check">Проверить</button>`;
    case 'cloze': {
      const c = makeCloze(w.example, w.es);
      return `<div class="study-cloze">${e(c.text)}</div>
        ${w.exampleRu ? `<div class="muted study-hint">${e(w.exampleRu)}</div>` : ''}
        <input id="study-input" type="text" placeholder="Какое слово пропущено?" autocapitalize="off" autocomplete="off">
        <button id="study-check">Проверить</button>`;
    }
    case 'verb': {
      const t = tenseById(w.tense);
      return `<div class="study-front es" lang="es"><b>${e(w.verb)}</b></div>
        <div class="muted study-hint">${e(w.ru)}</div>
        <div class="verb-ask"><span class="chip">${e(t ? t.title : w.tense)}</span><span class="chip chip-person" lang="es">${e(PERSONS[person])}</span></div>
        <input id="study-input" type="text" placeholder="Форма глагола…" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" lang="es">
        <button id="study-check">Проверить</button>`;
    }
    case 'fix':
      return `<div class="fix-wrong" lang="es">«${e(w.wrong)}»</div>
        ${w.topic ? `<div class="muted study-hint">Подсказка: ${e(w.topic)}</div>` : ''}
        <input id="study-input" type="text" placeholder="Как правильно?" autocapitalize="sentences" autocomplete="off" spellcheck="false" lang="es">
        <button id="study-check">Проверить</button>`;
    case 'gender':
      return `<div class="study-front es" lang="es"><b>${e(bareNoun(w.es))}</b></div>
        <div class="muted study-hint">${e(w.ru)}</div>
        <div class="gender-row"><button type="button" class="ghost" data-gender="el" aria-keyshortcuts="E">el</button><button type="button" class="ghost" data-gender="la" aria-keyshortcuts="L">la</button></div>`;
    case 'speak':
      return `<div class="study-front"><b>${e(w.ru)}</b></div><button id="study-speak">${icon('mic', 'ic ic-sm')} Сказать по-испански</button>`;
    case 'phrase':
      return `<div class="study-front phrase-ru"><b>${e(phrase.ru)}</b></div>
        <div class="phrase-timer" aria-hidden="true"><span style="animation-duration:${thinkSeconds(phrase)}s"></span></div>
        <button id="study-speak">${icon('mic', 'ic ic-sm')} Сказать по-испански</button>`;
    default:
      return `<div class="study-front"><b>${e(w.ru)}</b></div>`;
  }
}

const sayText = () => (currentType === 'phrase' ? phrase.es : current.kind === 'verb' ? verbForm(current) : withArticle(current));

// Повтор за образцом после ответа: оценку карточки не меняет, но фраза ещё раз проговаривается целиком.
async function repeatPhrase(container) {
  const card = current;
  const status = container.querySelector('#study-repeat-status');
  status.textContent = '';
  try {
    const heard = await recognizeOnce('es-ES', { title: 'Повтори фразу' });
    if (current !== card || !status.isConnected) return;
    const { result } = checkPhrase(card, phrase, heard);
    status.textContent = `${result === 'ok' ? 'Верно' : 'Услышал'}: «${heard}»`;
  } catch (err) {
    if (status.isConnected) status.textContent = err.message;
  }
}

function reveal(container, suggest, verdict = '', tokens = null) {
  const back = container.querySelector('#study-back');
  back.innerHTML = verdict + answerHtml(current, suggest, tokens);
  back.classList.remove('hidden');
  ['#study-reveal', '#study-check', '#study-speak', '#study-mute', '#study-unmute', '.phrase-timer'].forEach((s) => {
    const el = container.querySelector(s);
    if (el) el.classList.add('hidden');
  });
  back.querySelector('#study-say').onclick = () => speak(sayText());
  const again = back.querySelector('#study-repeat');
  if (again) again.onclick = () => repeatPhrase(container);
  if (currentType === 'phrase') speak(phrase.es);
  back.querySelectorAll('[data-g]').forEach((b) => { b.onclick = () => grade(container, b.dataset.g); });
}

async function grade(container, g) {
  if (busy) return;
  busy = true;
  try {
    const updated = fsrsSchedule(current, g, Date.now());
    await putWord(updated);
    await recordStudyDay();
    await recordActivity('review');
    if (g === 'again') await recordActivity('again');
    if (!container.querySelector('.study-card')) return; // ушли на другой экран
    queue = queue.filter((w) => w.id !== current.id);
    if (g === 'again') queue.push(updated); // вернуть в конец очереди на сегодня
    refreshBadge(queue.length);
    renderCard(container);
  } finally {
    busy = false;
  }
}

function renderCard(container) {
  if (queue.length === 0) { renderEmpty(container); return; }
  current = queue[0];
  phrase = phraseOf(current);
  const muted = isMuted();
  const caps = { tts: canSpeak(), asr: canRecognize() && !muted && mode !== 'quiet', phrase: !!phrase };
  currentType = pickCardType(current, caps, mode);
  person = Math.floor(Math.random() * PERSONS.length);
  if (currentType === 'cloze' && !makeCloze(current.example, current.es)) currentType = 'ru-es';
  const voiceCard = currentType === 'phrase' || currentType === 'speak';
  shownAt = Date.now();
  const needsReveal = ['ru-es', 'es-ru', 'listen'].includes(currentType);
  container.innerHTML = `
    <h1>Повторение <span class="muted">(осталось ${queue.length})</span></h1>
    <div class="study-card">
      <div class="study-type">${escapeHtml(CARD_TYPES[currentType])}</div>
      ${frontHtml(current, currentType)}
      ${needsReveal ? '<button id="study-reveal" aria-keyshortcuts="Space">Показать ответ</button>' : '<button id="study-giveup" class="ghost">Не знаю — показать</button>'}
      ${voiceCard ? '<button id="study-mute" class="link-btn">Сейчас не могу говорить</button>' : ''}
      ${muted && mode === 'mixed' ? '<button id="study-unmute" class="link-btn">Снова отвечать вслух</button>' : ''}
      <p id="study-status" class="status"></p>
      <div id="study-back" class="hidden"></div>
    </div>
    <a class="drills-mini" href="#drills">Тренажёры${icon('arrow', 'ic ic-sm')}</a>`;

  const q = (s) => container.querySelector(s);
  let selfCheck = false; // распознавание не сработало: ученик оценивает себя сам
  if (q('#study-reveal')) q('#study-reveal').onclick = () => reveal(container, null);
  if (q('#study-giveup')) q('#study-giveup').onclick = () => { q('#study-giveup').classList.add('hidden'); reveal(container, selfCheck ? null : 'again'); };
  if (q('#study-mute')) q('#study-mute').onclick = () => { setMuted(true); renderCard(container); };
  if (q('#study-unmute')) q('#study-unmute').onclick = () => { setMuted(false); renderCard(container); };
  if (q('#study-hear')) q('#study-hear').onclick = () => speak(current.es);
  if (currentType === 'listen' || currentType === 'es-ru') speak(current.es);

  container.querySelectorAll('[data-gender]').forEach((b) => {
    b.onclick = () => {
      const right = b.dataset.gender === nounGender(current);
      container.querySelectorAll('[data-gender]').forEach((x) => {
        x.disabled = true;
        if (x.dataset.gender === nounGender(current)) x.classList.add('right');
        else if (x === b) x.classList.add('wrong');
      });
      if (q('#study-giveup')) q('#study-giveup').classList.add('hidden');
      reveal(container, right ? 'good' : 'again', verdictHtml(right ? 'ok' : 'wrong', '', right ? '' : `Правильно: ${withArticle(current)}`));
    };
  });

  const input = q('#study-input');
  if (input) {
    const check = () => {
      const said = input.value.trim();
      if (!said) return;
      input.disabled = true;
      let r;
      let note = '';
      if (currentType === 'verb') r = checkForm(verbForm(current), said);
      else if (currentType === 'cloze') r = checkExact(makeCloze(current.example, current.es).answer, said);
      else if (currentType === 'fix') r = checkFix(current, said);
      else if (currentType === 'type') ({ result: r, note } = checkNounAnswer(current, said));
      else r = checkAnswer(current.es, said);
      if (currentType === 'verb' && r === 'close') note = 'Почти: проверьте ударение.';
      if (q('#study-giveup')) q('#study-giveup').classList.add('hidden');
      reveal(container, SUGGEST[r], verdictHtml(r, said, note));
    };
    q('#study-check').onclick = check;
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); check(); } });
    input.focus();
  }

  if (q('#study-speak')) {
    const card = current;
    const btn = q('#study-speak');
    btn.onclick = async () => {
      // Время считаем до начала речи, а не до конца фразы; первая попытка решает, успел или нет.
      if (btn.dataset.late === undefined) btn.dataset.late = currentType === 'phrase' && Date.now() - shownAt > thinkSeconds(phrase) * 1000 ? '1' : '';
      const late = !!btn.dataset.late;
      const timer = q('.phrase-timer');
      if (timer) timer.classList.add('stopped');
      const status = q('#study-status');
      status.textContent = 'Слушаю… говори сейчас';
      // Пока идёт запись, ученик мог открыть ответ или уйти с карточки.
      const open = () => current === card && btn.isConnected && !btn.classList.contains('hidden');
      try {
        // Для фразы эталон распознавателю не подсказываем: иначе он «услышит» правильный ответ вместо сказанного.
        const heard = await recognizeOnce('es-ES', currentType === 'phrase' ? { title: 'Скажи фразу по-испански' } : { expected: card.es, title: 'Скажите по-испански' });
        if (!open()) return;
        status.textContent = '';
        q('#study-giveup').classList.add('hidden');
        if (currentType === 'phrase') {
          const r = checkPhrase(card, phrase, heard);
          const note = r.note || (r.result === 'ok' && late ? 'Верно, но долго. В разговоре пауза короче, поэтому карточка вернётся раньше.' : '');
          reveal(container, suggestGrade(r.result, late), verdictHtml(r.result, heard, note), r.tokens);
        } else {
          const r = checkAnswer(card.es, heard);
          reveal(container, SUGGEST[r], verdictHtml(r, heard));
        }
      } catch (err) {
        if (!open()) return;
        selfCheck = true;
        q('#study-giveup').textContent = 'Показать ответ и оценить себя';
        status.textContent = `${err.message} Можно сказать ещё раз или открыть ответ.`;
      }
    };
  }
}

async function loadQueue(container, ignoreLimits = false) {
  const limits = ignoreLimits ? { maxNew: Infinity, maxReviews: Infinity } : await getLimits();
  const words = await getAllWords();
  const r = buildQueue(words, Date.now(), limits);
  queue = r.queue;
  held = r.held;
  if (!container.querySelector('#study-loading, h1')) return;
  refreshBadge(queue.length);
  renderCard(container);
}

// Клавиатура (Mac, iPad с клавиатурой): пробел/Enter — показать ответ, 1–4 — оценка.
export function keyAction(key, { revealed, typing }) {
  if (!revealed) {
    if (typing) return null;
    if (key === ' ' || key === 'Enter') return { reveal: true };
    if (key === 'e' || key === 'l') return { gender: key === 'e' ? 'el' : 'la' };
    return null;
  }
  const i = ['1', '2', '3', '4'].indexOf(key);
  return i >= 0 ? { grade: GRADE_BTNS[i].g } : null;
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (ev) => {
    const container = document.querySelector('#screen[data-screen="study"]');
    if (!container || !container.querySelector('.study-card') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const back = container.querySelector('#study-back');
    const revealed = back && !back.classList.contains('hidden');
    const t = ev.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !t.disabled;
    const act = keyAction(ev.key, { revealed, typing });
    if (!act) return;
    if (act.gender) {
      const btn = container.querySelector(`[data-gender="${act.gender}"]:not(:disabled)`);
      if (btn) { ev.preventDefault(); btn.click(); }
    } else if (act.reveal) {
      const btn = container.querySelector('#study-reveal:not(.hidden)');
      if (!btn) return;
      ev.preventDefault();
      btn.click();
    } else if (act.grade) {
      ev.preventDefault();
      grade(container, act.grade);
    }
  });
}

// Вернулись в приложение из фона — время на ответ отсчитываем заново.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    shownAt = Date.now();
    const bar = document.querySelector('.phrase-timer span');
    if (bar) { bar.style.animationName = 'none'; void bar.offsetWidth; bar.style.animationName = ''; }
  });
}

async function render(container) {
  current = null;
  container.innerHTML = '<h1>Повторение</h1><p class="status" id="study-loading">Загрузка…</p>';
  mode = (await getSetting('cardMode')) || 'mixed';
  await loadQueue(container);
}

registerFeature({ id: 'study', title: 'Повторение', icon: '🎓', order: 10, render });
