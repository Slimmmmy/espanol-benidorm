// Тренировка скороговорок в «Логопеде»: по кускам → целиком → три раза подряд с записью → проверка разборчивости.
import { recognizeOnce, canRecognize, setAudioSession } from './asr.js';
import { speak, stopSpeaking } from './tts.js';
import { escapeHtml } from './util.js';
import { diffWords } from './exercises.js';
import { recordActivity } from './activity.js';
import { getSetting, setSetting } from './db.js';
import { icon } from './icons.js';
import { TWISTERS, LEVELS, REPEATS, CLEAN_GOAL, twisterText, buildup, applyRun, isMastered, nextTwister, fmtSec } from './trabalenguas.js';

const STEPS = ['Куски', 'Целиком', `${REPEATS} раза`, 'Проверка'];
const MAX_RUN_MS = 60000;
let currentId = '';
let step = 0;
let live = null; // идущая запись: { stop, cancel }
let player = null; // проигрыватель своей записи

function stopPlayer() {
  if (!player) return;
  player.pause();
  URL.revokeObjectURL(player.src);
  player = null;
}

// Остановить всё, что звучит или пишется (смена режима, шага или экрана).
export function leaveTwisters() {
  if (live) live.cancel();
  stopPlayer();
}

// Засечь время и записать голос. Запись нужна, чтобы услышать себя; без микрофона работает просто секундомер.
async function startRun() {
  let stream = null;
  let rec = null;
  const chunks = [];
  if (typeof MediaRecorder !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    try {
      setAudioSession('play-and-record');
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.start();
    } catch (e) {
      rec = null;
    }
  }
  const release = () => {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    setAudioSession('playback');
  };
  if (!rec) release();
  const started = performance.now();
  return {
    recording: !!rec,
    elapsed: () => performance.now() - started,
    cancel() {
      if (rec && rec.state !== 'inactive') rec.stop();
      release();
    },
    async finish() {
      const ms = performance.now() - started;
      if (!rec) return { ms, blob: null };
      if (rec.state !== 'inactive') {
        await new Promise((resolve) => { rec.onstop = resolve; rec.stop(); });
      }
      release();
      return { ms, blob: chunks.length ? new Blob(chunks, { type: rec.mimeType || 'audio/mp4' }) : null };
    },
  };
}

export async function renderTwisters(box) {
  const e = escapeHtml;
  leaveTwisters();
  let progress = (await getSetting('twisters')) || {};
  if (!box.isConnected || box.dataset.mode !== 'twist') return;
  if (!currentId) currentId = nextTwister(progress).id;
  const t = TWISTERS.find((x) => x.id === currentId) || TWISTERS[0];
  const text = twisterText(t);
  const open = (id, s = 0) => { currentId = id; step = s; stopSpeaking(); renderTwisters(box); };

  const p = progress[t.id];
  const state = isMastered(p) ? 'освоено' : p ? `чистых подходов: ${p.clean} из ${CLEAN_GOAL}` : 'новая';
  box.innerHTML = `
    <div class="study-card">
      <div class="tw-meta"><span>${e(LEVELS[t.level])} · ${e(t.sound)}</span><span id="tw-state">${e(state)}</span></div>
      <div class="tw-text" lang="es">${e(text)}</div>
      <div class="muted tw-ru">${e(t.ru)}</div>
      <div class="word-local">${e(t.tip)}</div>
      <div class="tw-steps" role="group" aria-label="Шаги">${STEPS.map((s, i) => `<button type="button" class="chip-btn${i === step ? ' active' : ''}" data-step="${i}" aria-pressed="${i === step}">${e(s)}</button>`).join('')}</div>
      <div id="tw-step"></div>
    </div>
    <button type="button" id="tw-next" class="big ghost">Другая скороговорка</button>
    <details class="tch-extra"><summary>Все скороговорки (${TWISTERS.length})</summary>
      ${Object.entries(LEVELS).map(([lv, title]) => `<div class="section-label">${e(title)}</div>${TWISTERS.filter((x) => x.level === Number(lv)).map((x) => `
        <button type="button" class="tw-row${x.id === t.id ? ' active' : ''}" data-id="${x.id}"><span lang="es">${e(x.parts[0])}</span><span class="muted">${e(x.sound)}</span>${isMastered(progress[x.id]) ? icon('check', 'ic ic-sm') : ''}</button>`).join('')}`).join('')}
    </details>
    <p class="status">Текст народный, у него бывают варианты. <a href="${e(t.src)}" target="_blank" rel="noopener">Источник</a></p>`;
  box.querySelectorAll('[data-step]').forEach((b) => { b.onclick = () => open(t.id, Number(b.dataset.step)); });
  box.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => { open(b.dataset.id); window.scrollTo(0, 0); }; });
  box.querySelector('#tw-next').onclick = () => open(nextTwister(progress, t.id).id);
  const area = box.querySelector('#tw-step');
  const nextStep = () => open(t.id, step + 1);

  if (step === 0) {
    const chunks = buildup(t);
    let i = 0;
    const paint = () => {
      area.innerHTML = `
        <p class="status">Слушайте кусок и повторяйте вслух 2–3 раза. Собираем фразу с конца: так концовка выходит уверенно.</p>
        <div class="tw-chunk" lang="es">${e(chunks[i])}</div>
        <div class="dlg-controls">
          <button type="button" id="tw-say">${icon('sound', 'ic ic-sm')} Слушать</button>
          <button type="button" id="tw-more">${i + 1 < chunks.length ? `Ещё кусок (${i + 1} из ${chunks.length})` : 'К целой фразе'}</button>
        </div>`;
      area.querySelector('#tw-say').onclick = () => speak(chunks[i], 'es-ES', { slow: true });
      area.querySelector('#tw-more').onclick = () => {
        if (i + 1 >= chunks.length) { nextStep(); return; }
        i++;
        paint();
        speak(chunks[i], 'es-ES', { slow: true });
      };
    };
    paint();
  } else if (step === 1) {
    area.innerHTML = `
      <p class="status">Сначала медленно и чётко, потом в обычном темпе. Ускоряйтесь, только когда медленно выходит чисто.</p>
      <div class="dlg-controls">
        <button type="button" id="tw-slow">${icon('sound', 'ic ic-sm')} Медленно</button>
        <button type="button" id="tw-norm">${icon('sound', 'ic ic-sm')} Обычно</button>
        <button type="button" id="tw-more">Дальше</button>
      </div>`;
    area.querySelector('#tw-slow').onclick = () => speak(text, 'es-ES', { slow: true });
    area.querySelector('#tw-norm').onclick = () => speak(text);
    area.querySelector('#tw-more').onclick = nextStep;
  } else if (step === 2) {
    renderRun();
  } else {
    renderCheck();
  }

  function renderRun(note = '') {
    const best = (progress[t.id] || {}).best;
    area.innerHTML = `
      <p class="status">Скажите фразу ${REPEATS} раза подряд без остановки. Затем послушайте себя рядом с образцом и решите сами, чисто ли вышло.${best ? ` Лучшее чистое время: ${fmtSec(best)}.` : ''}</p>
      <div class="dlg-controls"><button type="button" id="tw-rec">${icon('mic', 'ic ic-sm')} Начать</button></div>
      <p id="tw-run" class="status" role="status">${e(note)}</p>
      <div id="tw-res"></div>`;
    const btn = area.querySelector('#tw-rec');
    btn.onclick = async () => {
      stopSpeaking();
      stopPlayer();
      btn.disabled = true;
      const run = await startRun();
      if (!btn.isConnected) { run.cancel(); return; }
      let timer = 0;
      const drop = () => { clearInterval(timer); run.cancel(); live = null; };
      live = { cancel: drop };
      const status = area.querySelector('#tw-run');
      const label = run.recording ? 'Идёт запись' : 'Микрофон недоступен, просто засекаю время';
      btn.disabled = false;
      btn.innerHTML = `${icon('check', 'ic ic-sm')} Готово`;
      const stop = async () => {
        clearInterval(timer);
        live = null;
        btn.disabled = true;
        const res = await run.finish();
        if (btn.isConnected) renderResult(res);
      };
      // Таймер пишет в .tw-time (aria-hidden), чтобы VoiceOver не читал каждую секунду.
      status.innerHTML = `${e(label)}… <span class="tw-time" aria-hidden="true"></span>`;
      const time = status.querySelector('.tw-time');
      timer = setInterval(() => {
        if (!btn.isConnected) { drop(); return; }
        time.textContent = fmtSec(run.elapsed());
        if (run.elapsed() >= MAX_RUN_MS) stop();
      }, 100);
      btn.onclick = stop;
    };
  }

  function renderResult({ ms, blob }) {
    if (blob) player = new Audio(URL.createObjectURL(blob));
    area.innerHTML = `
      <div class="sp-score">${fmtSec(ms)} за ${REPEATS} раза</div>
      <div class="dlg-controls">
        ${blob ? `<button type="button" id="tw-mine">${icon('play', 'ic ic-sm')} Моя запись</button>` : ''}
        <button type="button" id="tw-ref" class="ghost">${icon('sound', 'ic ic-sm')} Образец</button>
      </div>
      <p class="status">Все звуки на месте, без запинок?${blob ? ' Запись нигде не сохраняется.' : ''}</p>
      <div class="grade-row"><button type="button" class="hard" id="tw-bad">Запнулся</button><button type="button" class="ok" id="tw-good">Чисто</button></div>`;
    const mine = area.querySelector('#tw-mine');
    if (mine) mine.onclick = () => { stopSpeaking(); player.currentTime = 0; player.play().catch(() => {}); };
    area.querySelector('#tw-ref').onclick = () => { if (player) player.pause(); speak(text); };
    const grade = async (clean) => {
      area.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const before = (progress[t.id] || {}).best;
      progress = applyRun((await getSetting('twisters')) || {}, t.id, { clean, ms });
      await setSetting('twisters', progress);
      recordActivity('speech');
      stopPlayer();
      if (!area.isConnected) return;
      const now = progress[t.id];
      box.querySelector('#tw-state').textContent = isMastered(now) ? 'освоено' : `чистых подходов: ${now.clean} из ${CLEAN_GOAL}`;
      renderRun(!clean ? 'Ничего страшного: вернитесь к кускам или повторите медленнее.'
        : before && ms < before ? 'Чисто, и это ваше лучшее время!'
          : isMastered(now) ? 'Чисто! Скороговорка освоена, можно брать следующую.' : 'Чисто! Сделайте ещё подход или перейдите к проверке.');
    };
    area.querySelector('#tw-bad').onclick = () => grade(false);
    area.querySelector('#tw-good').onclick = () => grade(true);
  }

  function renderCheck() {
    area.innerHTML = `
      <p class="status">Скажите фразу один раз в обычном темпе. Проверим, все ли слова понятны на слух.</p>
      <div class="dlg-controls"><button type="button" id="tw-asr"${canRecognize() ? '' : ' disabled'}>${icon('mic', 'ic ic-sm')} Говорить</button></div>
      <p id="tw-msg" class="status" role="status">${canRecognize() ? '' : 'Распознавание речи недоступно в этом браузере.'}</p>
      <div id="tw-res"></div>
      <details class="tch-extra"><summary>Что эта проверка умеет</summary>
        <p class="status">Она показывает, какие слова программа узнала, а какие пропали или слились. Она не слышит, хорош ли раскат rr, межзубное ли z, верны ли ударение и мелодия, и сама исправляет слова по смыслу. Редкие слова вроде desenladrillador она может не узнать, даже если вы сказали верно. Качество звуков оценивайте на слух в шаге «3 раза».</p>
      </details>`;
    const btn = area.querySelector('#tw-asr');
    btn.onclick = async () => {
      stopSpeaking();
      const msg = area.querySelector('#tw-msg');
      const res = area.querySelector('#tw-res');
      res.innerHTML = '';
      msg.textContent = 'Слушаю…';
      btn.disabled = true;
      try {
        // Ожидаемую фразу намеренно не передаём: с подсказкой распознаватель «дослышал» бы её за ученика.
        const heard = await recognizeOnce('es-ES', { title: 'Скажите скороговорку' });
        recordActivity('speech');
        if (!area.isConnected) return;
        const d = diffWords(text, heard);
        msg.textContent = '';
        res.innerHTML = `
          <div class="sp-score">Узнано слов: ${d.correct} из ${d.total}</div>
          <div class="dict-res" lang="es">${d.tokens.map((x) => `<span class="${x.ok ? 'w-ok' : 'w-bad'}">${e(x.w)}</span>`).join(' ')}</div>
          <div class="word-ex">Распозналось: «${e(heard)}»</div>`;
      } catch (err) {
        if (area.isConnected) msg.textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    };
  }
}
