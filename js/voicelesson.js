// «Урок голосом»: урок учебника как разговор, телефон лежит рядом. Она объясняет по-русски с испанскими примерами,
// сигнал — и микрофон включается сам; ответ проверяется сразу, ошибки уходят в карточки.
// Экран должен гореть: iPhone глушит микрофон страницы, когда он гаснет, поэтому держим его и встаём на паузу, если погас.
import { onRoute } from './app.js';
import { getSetting, setSetting } from './db.js';
import { voiceLessonTurn } from './claude.js';
import { buildProfile, recordLesson } from './profile.js';
import { lessonBrief, recordResult, PASS } from './textbook.js';
import { recognizeOnce, canRecognize, cancelRecognition, prepareMic, canMixLanguages, asrStatus } from './asr.js';
import { speakMixed, splitByLang, playCue, stopSpeaking, ttsLastError } from './tts.js';
import { logMistakes } from './mistakes.js';
import { recordActivity } from './activity.js';
import { autoSync } from './sync.js';
import { enableWordPick } from './wordpick.js';
import { escapeHtml } from './util.js';
import { icon } from './icons.js';

const e = escapeHtml;

// Фон на кухне меняется, а над ответом думают: ждём дольше и меряем шум всё время.
const LISTEN = { silenceMs: 2200, noSpeechMs: 20000, maxMs: 30000, adaptive: true };
export const MIN_ANSWERS = 6; // меньше — по уроку ещё нельзя судить, пройден ли он
export const WRAP_AFTER = 28; // ответов: дальше просим подводить итог
const WRAP_NOTE = '\n(Урок идёт долго: заканчивай пункт, подведи итог и заверши.)';
const MAX_MISSES = 3;

// ── Чистые функции (покрыты тестами) ─────────────────
export function newLesson(step) {
  return { step, history: [], answers: 0, correct: 0, mistakes: [], point: 0, ended: false, done: false, passed: false };
}

// Ответ ученика → сообщение истории. Пометка про время хранится в самом сообщении, чтобы история не менялась задним числом.
export function addAnswer(l, text) {
  const n = l.history.filter((m) => m.role === 'user').length + 1;
  l.history.push({ role: 'user', text, content: n >= WRAP_AFTER ? text + WRAP_NOTE : text });
}

// Реплика учителя → счёт, пункт плана. Возвращает ошибку для журнала (или null).
export function applyTurn(l, r) {
  const answered = l.history.length > 0;
  l.history.push({ role: 'assistant', content: JSON.stringify(r), say: r.say, listen: r.listen === 'ru' ? 'ru' : 'es' });
  l.point = Math.max(l.point, Math.min(l.step.points.length, Number(r.point) || 0));
  l.ended = !!r.end;
  if (!answered || (r.check !== 'correct' && r.check !== 'wrong')) return null;
  l.answers++;
  if (r.check === 'correct') { l.correct++; return null; }
  const m = r.mistake || {};
  if (!m.wrong || !m.right) return null;
  const out = { wrong: m.wrong, right: m.right, topic: m.topic || l.step.topic || '' };
  l.mistakes.push(out);
  return out;
}

// Засчитываем урок, только если план пройден до конца и ответов достаточно.
export const isLessonPassed = (l) => l.ended && l.point >= l.step.points.length && l.answers >= MIN_ANSWERS && l.correct / l.answers >= PASS;

export const sayHtml = (text) => splitByLang(text).map((p) => (p.lang === 'es' ? `<span class="tb-es" lang="es">${e(p.text)}</span>` : e(p.text))).join('');

// ── Состояние ────────────────────────────────────────
let L = null;        // урок остаётся в памяти: ушли с экрана — можно продолжить
let view = null;     // { container, nav }
let profile = null;  // снимок на весь урок, чтобы работал кэш промпта
let run = 0;         // номер текущего цикла: пауза его меняет, и старый цикл останавливается
let active = false;
let lock = null;

export const voiceLessonState = (id) => (L && !L.done && L.history.length && L.step.id === id ? L : null);

const PHASES = {
  think: ['Думаю…', 'Сейчас отвечу'],
  say: ['Говорю', 'После сигнала отвечай вслух'],
  listen: ['Слушаю', 'Отвечай вслух'],
  save: ['Подвожу итог…', ''],
};
const PAUSED = 'Нажми «Продолжить» — вернёмся к последнему вопросу.';

async function keepAwake(on) {
  const old = lock;
  lock = null;
  if (old) old.release().catch(() => {});
  if (!on || !navigator.wakeLock) return;
  try {
    const got = await navigator.wakeLock.request('screen');
    if (active) lock = got; else got.release().catch(() => {});
  } catch (err) { /* экономия заряда: экран может погаснуть, тогда сработает пауза */ }
}

const q = (sel) => (view ? view.container.querySelector(sel) : null);

function setPhase(id) {
  const box = q('#vl-state');
  if (!box) return;
  box.dataset.phase = id;
  q('#vl-phase').textContent = PHASES[id][0];
  q('#vl-note').textContent = PHASES[id][1];
}

function paint() {
  if (!q('#vl-now')) return;
  const { history, step, point, answers, correct } = L;
  const last = history[history.length - 1];
  const say = history.filter((m) => m.role === 'assistant').pop();
  const now = q('#vl-now');
  now.innerHTML = `${say ? `<div class="vl-say">${sayHtml(say.say)}</div>` : ''}${last && last.role === 'user' ? `<div class="muted">Ты: ${e(last.text)}</div>` : ''}`;
  now.querySelectorAll('.tb-es').forEach((el) => enableWordPick(el));
  q('#vl-bar').style.width = `${Math.round((point / step.points.length) * 100)}%`;
  q('#vl-score').textContent = `Пункт ${Math.max(1, point)} из ${step.points.length}${answers ? ` · верно ${correct} из ${answers}` : ''}`;
  q('#vl-log').innerHTML = history.map((m) => (m.role === 'user'
    ? `<div class="chat-msg chat-me">${e(m.text)}</div>` : `<div class="chat-msg chat-bot">${sayHtml(m.say)}</div>`)).join('');
  q('#vl-all').classList.toggle('hidden', history.length < 2);
}

function paintButtons() {
  const b = q('#vl-toggle');
  if (!b) return;
  b.innerHTML = active ? 'Пауза' : `${icon('play', 'ic ic-sm')} Продолжить`;
  q('#vl-repeat').disabled = !active;
}

// ── Ход урока ────────────────────────────────────────
function pause(message = '') {
  run++;
  active = false;
  stopSpeaking();
  cancelRecognition();
  keepAwake(false);
  const box = q('#vl-state');
  if (!box || L.done) return;
  box.dataset.phase = 'pause';
  q('#vl-phase').textContent = 'Пауза';
  q('#vl-note').textContent = message ? `${message} ${PAUSED}` : PAUSED;
  paintButtons();
}

async function nextTurn(alive) {
  const ask = () => voiceLessonTurn(lessonBrief(L.step), profile, L.history.map((m) => ({ role: m.role, content: m.content })), { oneLang: !canMixLanguages() });
  try { return await ask(); } catch (err) {
    // Одна осечка сети не должна звать человека к телефону.
    await new Promise((r) => setTimeout(r, 2000));
    if (!alive()) return null;
    return ask();
  }
}

// Слушаем, пока не будет ответа. Возвращает текст или '' (урок на паузе).
async function hear(alive, listen) {
  let misses = 0;
  while (alive()) {
    setPhase('listen');
    await playCue('listen');
    if (!alive()) return '';
    try {
      const text = await recognizeOnce(listen === 'ru' ? 'ru-RU' : 'es-ES', {
        title: 'Слушаю…', hint: canMixLanguages() ? 'По-испански или вопрос по-русски' : (listen === 'ru' ? 'Сейчас по-русски' : 'Сейчас по-испански'), alt: [listen === 'ru' ? 'es-ES' : 'ru-RU'], vad: LISTEN, trim: true,
      });
      if (alive()) await playCue('heard');
      return text;
    } catch (err) {
      if (!alive()) return '';
      if (err.code === 'aborted') { pause(); return ''; }
      const retry = ['no-speech', 'unclear', 'switched'].includes(err.code);
      if (!retry) { await playCue('error'); if (alive()) pause(err.message); return ''; }
      if (err.code !== 'switched') misses++;
      setPhase('say');
      if (misses >= MAX_MISSES) {
        await speakMixed('Тебя не слышно. Ставлю урок на паузу.');
        if (alive()) pause(err.message);
        return '';
      }
      await speakMixed(err.code === 'no-speech' ? 'Я слушаю. Если ответа нет, скажи: не знаю.' : 'Плохо слышно. Скажи ещё раз.');
    }
  }
  return '';
}

async function loop() {
  const my = ++run;
  active = true;
  const alive = () => my === run && !!q('#vl-state');
  keepAwake(true);
  paintButtons();
  while (alive()) {
    const last = L.history[L.history.length - 1];
    if (!last || last.role === 'user') {
      setPhase('think');
      let r;
      try { r = await nextTurn(alive); } catch (err) {
        if (!alive()) return;
        await playCue('error');
        if (alive()) pause(err.message);
        return;
      }
      if (!alive() || !r) return;
      const mistake = applyTurn(L, r);
      if (mistake) logMistakes([mistake], 'voice').catch(() => {});
      paint();
      continue;
    }
    setPhase('say');
    await speakMixed(last.say);
    if (!alive()) return;
    const voiceErr = ttsLastError();
    const micErr = asrStatus().blocked;
    q('#vl-warn').textContent = [voiceErr && `Говорит голос телефона: ${voiceErr}`, micErr && `Речь распознаёт телефон: ${micErr}`].filter(Boolean).join(' ');
    if (L.ended) { await finish(); return; }
    const text = await hear(alive, last.listen);
    if (!alive() || !text) return;
    addAnswer(L, text);
    paint();
  }
}

async function finish() {
  if (L.done) return;
  pause();
  const l = L;
  l.done = true;
  setPhase('save');
  l.passed = isLessonPassed(l);
  if (l.answers) {
    if (l.passed) await setSetting('textbook', recordResult(await getSetting('textbook'), l.step.id, l.correct, l.answers));
    await recordActivity('lesson');
    await recordLesson({ topic: `${l.label}: ${l.step.title} (голосом)`, date: Date.now(), score: `${l.correct}/${l.answers}` });
    autoSync();
  }
  if (L === l) renderResult();
}

function renderResult() {
  const box = q('#vl-main');
  if (!box) return;
  const { answers, correct, mistakes, passed } = L;
  const verdict = passed ? '<div class="gr-ok">Урок пройден!</div>'
    : `<div class="word-ex">${L.ended ? `Чтобы урок засчитался, нужно ${Math.round(PASS * 100)}% верных ответов.` : 'Урок не закончен, поэтому не засчитан.'} Можно пройти упражнения в учебнике.</div>`;
  box.innerHTML = `<div class="study-card"><b>${answers ? `Верно ${correct} из ${answers}` : 'Ответов пока не было'}</b>${verdict}</div>
    ${mistakes.length ? `<h2>Ошибки урока</h2>${mistakes.map((m) => `<div class="lesson-ex"><div class="gr-bad">${e(m.wrong)}</div><div class="gr-ok">→ ${e(m.right)}</div></div>`).join('')}
      <p class="muted">Они придут в повторение карточками.</p>` : ''}
    <button id="vl-theory" class="big">Открыть урок в учебнике</button>
    <button id="vl-toc" class="ghost wide">К оглавлению</button>`;
  q('#vl-theory').onclick = view.nav.onTheory;
  q('#vl-toc').onclick = view.nav.onToc;
}

export async function openVoiceLesson(container, step, nav) {
  if (active) pause();
  view = { container, nav };
  if (!voiceLessonState(step.id)) { L = newLesson(step); profile = null; }
  L.label = nav.label;
  window.scrollTo(0, 0);
  container.innerHTML = `
    <p class="tb-kicker">${e(nav.label)} · голосом</p>
    <h1>${e(step.title)}</h1>
    <div id="vl-main">
      <div id="vl-state" class="study-card vl-state" data-phase="pause" role="status">
        <span class="vl-dot" aria-hidden="true"></span><div><b id="vl-phase">Урок голосом</b><div id="vl-note" class="muted"></div></div>
      </div>
      <div class="tb-bar"><span id="vl-bar" style="width:0"></span></div>
      <p id="vl-score" class="muted"></p>
      <div id="vl-now"></div>
      <p id="vl-warn" class="status"></p>
      <div class="vl-btns"><button id="vl-toggle" class="big">${icon('play', 'ic ic-sm')} Начать</button>
        <button id="vl-repeat" class="ghost" disabled>Повторить</button></div>
      <button id="vl-end" class="ghost wide">Закончить урок</button>
      <p class="muted">Положи телефон рядом экраном вверх и не блокируй его: с погасшим экраном iPhone отключает микрофон. Если звука нет, выключи беззвучный режим.</p>
      <details id="vl-all" class="tch-extra hidden"><summary>Весь разговор</summary><div id="vl-log" class="chat-log"></div></details>
    </div>`;
  paint();
  q('#vl-end').onclick = () => (L.answers ? finish() : (pause(), nav.onTheory()));
  q('#vl-repeat').onclick = () => { pause(); loop(); };
  q('#vl-toggle').onclick = async () => {
    if (active) { pause(); return; }
    const b = q('#vl-toggle');
    b.disabled = true;
    try {
      if (!canRecognize()) throw new Error('В этом браузере нет доступа к микрофону.');
      await prepareMic();
      if (!profile) profile = await buildProfile();
      if (b.isConnected) loop();
    } catch (err) {
      const note = q('#vl-note');
      if (note) note.textContent = err.message;
    } finally { b.disabled = false; }
  };
  if (L.history.length) { q('#vl-note').textContent = PAUSED; paintButtons(); }
  else q('#vl-note').textContent = 'Около 15 минут. Я объясняю и спрашиваю, ты отвечаешь вслух после сигнала.';
}

onRoute(() => { if (active) pause(); });
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden && active) pause('Экран погас или открылось другое приложение.'); });
}
