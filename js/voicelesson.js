// «Урок голосом»: урок учебника как разговор, телефон лежит рядом. Она объясняет по-русски с испанскими примерами,
// сигнал — и микрофон включается сам; ответ проверяется сразу, ошибки уходят в карточки.
// Экран должен гореть: iPhone глушит микрофон страницы, когда он гаснет, поэтому держим его и встаём на паузу, если погас.
import { onRoute } from './app.js';
import { getSetting, setSetting } from './db.js';
import { voiceLessonTurn } from './claude.js';
import { buildProfile, recordLesson } from './profile.js';
import { lessonBrief, recordResult, stepById, PASS } from './textbook.js';
import { recognizeOnce, canRecognize, cancelRecognition, prepareMic, canMixLanguages, asrStatus } from './asr.js';
import { speakParts, normalizeParts, playCue, stopSpeaking, ttsLastError, ttsStatus } from './tts.js';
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
  return { step, history: [], answers: 0, correct: 0, mistakes: [], point: 0, part: 0, ended: false, done: false, passed: false };
}

// Ответ ученика → сообщение истории. Пометка про время хранится в самом сообщении, чтобы история не менялась задним числом.
// heard — что расслышано: { es, ru }. Одна запись распознана на обоих языках; какой вариант настоящий, решает учитель: он знает вопрос.
export function addAnswer(l, heard, listen = 'es') {
  const { es = '', ru = '' } = heard;
  const text = (listen === 'ru' ? ru || es : es || ru);
  const said = es && ru ? `[es] ${es}\n[ru] ${ru}` : text;
  const n = l.history.filter((m) => m.role === 'user').length + 1;
  l.history.push({ role: 'user', text, heard: { es, ru }, content: n >= WRAP_AFTER ? said + WRAP_NOTE : said });
}

// Реплика учителя → счёт, пункт плана. Возвращает ошибку для журнала (или null).
export function applyTurn(l, r) {
  const answered = l.history.length > 0;
  const said = l.history[l.history.length - 1];
  if (said && said.heard && said.heard[r.heard]) said.text = said.heard[r.heard]; // на экране — тот вариант, который понял учитель
  l.history.push({ role: 'assistant', content: JSON.stringify(r), say: normalizeParts(r.say), listen: r.listen === 'ru' ? 'ru' : 'es' });
  l.part = 0;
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

// С какого куска повторить вопрос, если реплика уже прозвучала: последняя русская фраза и всё после неё.
export const questionPart = (parts) => Math.max(0, parts.map((p) => p.lang).lastIndexOf('ru'));

export const sayHtml = (parts) => parts.map((p) => (p.lang === 'es' ? `<span class="tb-es" lang="es">${e(p.text)}</span>` : e(p.text))).join(' ');

// Урок → запись в базе и обратно (сам урок учебника хранится по id).
export function packLesson(l) {
  const { step, ...rest } = l;
  return { ...rest, stepId: step.id, savedAt: Date.now() };
}
export function unpackLesson(rec) {
  const step = stepById(rec && rec.stepId);
  if (!step || !Array.isArray(rec.history)) return null;
  const { stepId, savedAt, ...rest } = rec;
  return { ...newLesson(step), ...rest, step };
}

// ── Состояние ────────────────────────────────────────
let L = null;        // урок на экране
const open = {};     // начатые уроки по id: можно продолжить и после перезапуска приложения
let view = null;     // { container, nav }
let profile = null;  // снимок на весь урок, чтобы работал кэш промпта
let run = 0;         // номер текущего цикла: пауза его меняет, и старый цикл останавливается
let active = false;
let lock = null;

export const voiceLessonState = (id) => open[id] || null;

const MAX_OPEN = 5;
function save() {
  if (L.done) delete open[L.step.id];
  else if (L.history.length) open[L.step.id] = L;
  const list = Object.values(open).map((l) => (l === L ? packLesson(l) : { ...packLesson(l), savedAt: l.savedAt || 0 }));
  L.savedAt = Date.now();
  setSetting('voiceLessons', list.sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_OPEN)).catch(() => {});
}

let restored = null;
export function restoreVoiceLessons() {
  if (!restored) {
    restored = getSetting('voiceLessons').then((list) => {
      for (const rec of list || []) {
        const l = unpackLesson(rec);
        if (l && !open[l.step.id]) open[l.step.id] = { ...l, savedAt: rec.savedAt };
      }
    }).catch(() => {});
  }
  return restored;
}

const PHASES = {
  think: ['Думаю…', 'Сейчас отвечу'],
  say: ['Говорю', 'После сигнала отвечай вслух'],
  listen: ['Слушаю', 'Отвечай вслух'],
  save: ['Подвожу итог…', ''],
};
const PAUSED = 'Нажми «Продолжить» — продолжим с этого же места.';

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
  if (L && !L.done) save();
  const box = q('#vl-state');
  if (!box || L.done) return;
  box.dataset.phase = 'pause';
  q('#vl-phase').textContent = 'Пауза';
  q('#vl-note').textContent = message ? `${message} ${PAUSED}` : PAUSED;
  paintButtons();
}

async function nextTurn(alive) {
  const ask = () => voiceLessonTurn(lessonBrief(L.step), profile, L.history.map((m) => ({ role: m.role, content: m.content })), { oneLang: !canMixLanguages(), male: ttsStatus().main === 'm' });
  try { return await ask(); } catch (err) {
    // Одна осечка сети не должна звать человека к телефону.
    await new Promise((r) => setTimeout(r, 2000));
    if (!alive()) return null;
    return ask();
  }
}

const sayRu = (text) => speakParts([{ lang: 'ru', text }]);

// Слушаем, пока не будет ответа. Возвращает { es, ru } или null (урок на паузе).
async function hear(alive, listen) {
  let misses = 0;
  while (alive()) {
    setPhase('listen');
    await playCue('listen');
    if (!alive()) return null;
    try {
      const got = await recognizeOnce(listen === 'ru' ? 'ru-RU' : 'es-ES', {
        title: 'Слушаю…', hint: canMixLanguages() ? 'По-испански или вопрос по-русски' : (listen === 'ru' ? 'Сейчас по-русски' : 'Сейчас по-испански'), alt: listen === 'ru' ? 'es-ES' : 'ru-RU', vad: LISTEN, trim: true,
      });
      if (alive()) await playCue('heard');
      return { es: got['es-ES'] || '', ru: got['ru-RU'] || '' };
    } catch (err) {
      if (!alive()) return null;
      if (err.code === 'aborted') { pause(); return null; }
      const retry = ['no-speech', 'unclear', 'switched'].includes(err.code);
      if (!retry) { await playCue('error'); if (alive()) pause(err.message); return null; }
      if (err.code !== 'switched') misses++;
      setPhase('say');
      if (misses >= MAX_MISSES) {
        await sayRu('Тебя не слышно. Ставлю урок на паузу.');
        if (alive()) pause(err.message);
        return null;
      }
      await sayRu(err.code === 'no-speech' ? 'Я слушаю. Если не знаешь, так и скажи.' : 'Плохо слышно. Скажи ещё раз, пожалуйста.');
    }
  }
  return null;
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
      save();
      paint();
      continue;
    }
    setPhase('say');
    await speakParts(last.say, { from: Math.max(0, Math.min(L.part, last.say.length - 1)), onPart: (i) => { if (alive()) L.part = i; } });
    if (!alive()) return;
    L.part = questionPart(last.say); // пауза во время ответа: повторим только вопрос
    if (ttsLastError()) L.voiceErr = ttsLastError();
    const voiceErr = L.voiceErr;
    const micErr = asrStatus().blocked;
    q('#vl-warn').textContent = [voiceErr && `Говорит голос телефона: ${voiceErr}`, micErr && `Речь распознаёт телефон: ${micErr}`].filter(Boolean).join(' ');
    if (L.ended) { await finish(); return; }
    const heard = await hear(alive, last.listen);
    if (!alive() || !heard) return;
    addAnswer(L, heard, last.listen);
    save();
    paint();
  }
}

async function finish() {
  if (L.done) return;
  pause();
  const l = L;
  l.done = true;
  save();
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
  await restoreVoiceLessons();
  L = voiceLessonState(step.id) || newLesson(step);
  profile = null;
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
      <button id="vl-restart" class="ghost wide${L.history.length ? '' : ' hidden'}">Начать урок сначала</button>
      <p class="muted">Положи телефон рядом экраном вверх и не блокируй его: с погасшим экраном iPhone отключает микрофон. Если звука нет, выключи беззвучный режим.</p>
      <details id="vl-all" class="tch-extra hidden"><summary>Весь разговор</summary><div id="vl-log" class="chat-log"></div></details>
    </div>`;
  paint();
  q('#vl-end').onclick = () => (L.answers ? finish() : (pause(), nav.onTheory()));
  q('#vl-repeat').onclick = () => { pause(); L.part = 0; loop(); };
  q('#vl-restart').onclick = () => { pause(); delete open[step.id]; openVoiceLesson(container, step, nav); };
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
