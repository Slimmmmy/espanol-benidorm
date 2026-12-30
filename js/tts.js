// Озвучка испанского. Два движка:
//  • Google Cloud Text-to-Speech, голоса Chirp 3 HD (es-ES) — живой кастильский испанский;
//  • голос устройства (Web Speech API) — запасной вариант, если нет ключа или сети.
// Озвученные фразы кэшируются (Cache Storage): повтор бесплатный и работает офлайн.
import { getSetting } from './db.js';
import { setAudioSession } from './asr.js';

// ── Голос устройства ─────────────────────────────────
const ENHANCED = /enhanced|premium|siri|m[oó]nica|paulina|marisol|lucia|sergio|jorge|carlos/i;

let preferredVoiceURI = null;
let voiceRate = 1;

// Испанский из Испании (es-ES) важнее «улучшенного» латиноамериканского голоса.
function voiceScore(v) {
  let s = 0;
  if ((v.lang || '').toLowerCase().replace('_', '-') === 'es-es') s += 20;
  if (ENHANCED.test(v.name || '')) s += 10;
  if (v.localService) s += 1;
  return s;
}

export function pickBestVoice(voices, preferredURI) {
  const list = Array.isArray(voices) ? voices : [];
  if (preferredURI) {
    const exact = list.find((v) => v.voiceURI === preferredURI);
    if (exact) return exact;
  }
  const es = list.filter((v) => (v.lang || '').toLowerCase().startsWith('es'));
  if (es.length === 0) return null;
  return es.slice().sort((a, b) => voiceScore(b) - voiceScore(a))[0];
}

export function listEsVoices(voices) {
  const es = (Array.isArray(voices) ? voices : []).filter((v) => (v.lang || '').toLowerCase().startsWith('es'));
  return es.slice().sort((a, b) => voiceScore(b) - voiceScore(a));
}

export function getVoicesAsync() {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) { resolve([]); return; }
    const ready = speechSynthesis.getVoices();
    if (ready.length) { resolve(ready); return; }
    speechSynthesis.addEventListener('voiceschanged', () => resolve(speechSynthesis.getVoices()), { once: true });
    setTimeout(() => resolve(speechSynthesis.getVoices()), 1200);
  });
}

function currentVoice() {
  return pickBestVoice(speechSynthesis.getVoices(), preferredVoiceURI);
}

function deviceSpeakAvailable() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function deviceUtterance(text, lang, opts, pitch = 1) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const v = currentVoice();
  if (v) u.voice = v;
  u.rate = opts.slow ? Math.max(0.5, voiceRate * 0.7) : voiceRate;
  u.pitch = pitch;
  return u;
}

// ── Google Chirp 3 HD ────────────────────────────────
export const GOOGLE_VOICES = [
  { id: 'Kore', gender: 'f', label: 'Kore — женский, тёплый' },
  { id: 'Aoede', gender: 'f', label: 'Aoede — женский, лёгкий' },
  { id: 'Leda', gender: 'f', label: 'Leda — женский, молодой' },
  { id: 'Zephyr', gender: 'f', label: 'Zephyr — женский, яркий' },
  { id: 'Charon', gender: 'm', label: 'Charon — мужской, спокойный' },
  { id: 'Puck', gender: 'm', label: 'Puck — мужской, бодрый' },
  { id: 'Fenrir', gender: 'm', label: 'Fenrir — мужской, энергичный' },
  { id: 'Orus', gender: 'm', label: 'Orus — мужской, низкий' },
];
const GOOGLE_URL = 'https://texttospeech.googleapis.com/v1/text:synthesize';
const VOICES_URL = 'https://texttospeech.googleapis.com/v1/voices';
// v2: несжатый WAV вместо MP3 32 кбит/с — заметно чище звук. Старый кэш удаляет service worker.
export const TTS_CACHE = 'espanol-tts-v2';
const SLOW_RATE = 0.8;

const cfg = { engine: 'device', key: '', female: 'Kore', male: 'Charon', main: 'f', rate: 1 };
let lastError = '';
let rateUnsupported = false; // голос не принимает speakingRate → ускоряем/замедляем на телефоне
let lastUsed = { engine: '', voice: '' };

// Короткое имя голоса Chirp 3 HD («Kore») или полное («es-ES-Studio-C»).
export function googleVoiceName(id) {
  return String(id || '').includes('-') ? id : `es-ES-Chirp3-HD-${id}`;
}

// Тот же голос по-русски: у Chirp 3 HD одно имя на все языки. У остальных семейств пары нет — берём голос того же пола.
export function russianVoiceName(id, gender = 'f') {
  const short = String(id || '').replace(/^es-ES-Chirp3-HD-/, '');
  return `ru-RU-Chirp3-HD-${short && !short.includes('-') ? short : (gender === 'm' ? 'Charon' : 'Kore')}`;
}

// Русская речь с испанскими вставками → куски по языкам: латиница — испанский, кириллица — русский.
// Склеенные куски дают исходный текст. Чистая функция.
export function splitByLang(text) {
  const out = [];
  let lead = ''; // знаки перед первым словом
  for (const tok of String(text || '').match(/[\p{L}\p{M}'’]+|[^\p{L}\p{M}'’]+/gu) || []) {
    const last = out[out.length - 1];
    if (!/\p{L}/u.test(tok)) { if (last) last.text += tok; else lead += tok; continue; }
    const lang = /\p{Script=Cyrillic}/u.test(tok) ? 'ru' : 'es';
    if (last && last.lang === lang) { last.text += tok; continue; }
    // Открывающие знаки («¿¡( и дефис окончания) относятся к следующему куску.
    let open = '';
    if (last) {
      open = (/[¿¡«"“([\-–—]+$/u.exec(last.text) || [''])[0];
      last.text = last.text.slice(0, last.text.length - open.length);
    }
    out.push({ lang, text: lead + open + tok });
    lead = '';
  }
  return out;
}

// Кусок → то, что произносим: без разметки и повисших знаков.
export const speakable = (s) => String(s || '').replace(/[*_`#>«»"“”()[\]]/g, ' ').replace(/\s+/g, ' ').replace(/ (?=[.,!?…;:])/g, '').replace(/^[\s,.;:\-–—]+/, '').replace(/[\s,;:\-–—]+$/, '').trim();

// Похожие буквы двух алфавитов: модель иногда пишет «Нe» с латинской «e», и слово рвётся на два языка.
const LAT = 'aeopcyxkmtbhABEKMHOPCTYX';
const CYR = 'аеорсухкмтвнАВЕКМНОРСТУХ';
function fixLookalikes(text, lang) {
  const [from, to] = lang === 'ru' ? [LAT, CYR] : [CYR, LAT];
  return String(text || '').replace(/[\p{L}\p{M}]+/gu, (w) => {
    const mixed = /\p{Script=Cyrillic}/u.test(w) && /\p{Script=Latin}/u.test(w);
    if (!mixed && !(w.length === 1 && lang === 'ru')) return w;
    return [...w].map((c) => { const i = from.indexOf(c); return i < 0 ? c : to[i]; }).join('');
  });
}

const MAX_PART = 260;
// Куски реплики → то, что уходит в озвучку: в каждом один язык, соседние на одном языке склеены (голосу нужен контекст),
// каждый — законченная фраза с большой буквы и с точкой. Чистая функция.
export function normalizeParts(parts) {
  const out = [];
  for (const p of parts || []) {
    const lang = p && p.lang === 'es' ? 'es' : 'ru';
    for (const seg of splitByLang(fixLookalikes(p && p.text, lang))) {
      let t = speakable(seg.text);
      if (!t) continue;
      t = t[0].toUpperCase() + t.slice(1);
      if (!/[.!?…]$/.test(t)) t += '.';
      const last = out[out.length - 1];
      if (last && last.lang === seg.lang && last.text.length + t.length < MAX_PART) last.text += ` ${t}`;
      else out.push({ lang: seg.lang, text: t });
    }
  }
  return out;
}

// Реплика, в которой языки перемешаны внутри фразы: на слух это обрывки вроде «а», «а не», и синтезатор их коверкает.
export function isChoppy(parts) {
  return (parts || []).some((p) => {
    const segs = splitByLang(fixLookalikes(p && p.text, p && p.lang)).filter((x) => speakable(x.text));
    return segs.length > 1 || (segs[0] && segs[0].lang !== p.lang);
  }) || normalizeParts(parts).some((p) => p.lang === 'ru' && /^(а|и|но|или|не|у|в|с|к|на|а не|а у|и не|но не)\.$/i.test(p.text));
}

// Тело запроса к Google TTS. Чистая функция.
export function buildGoogleRequest(text, voiceId, rate = 1) {
  const name = googleVoiceName(voiceId);
  const audioConfig = { audioEncoding: 'LINEAR16', sampleRateHertz: 24000 };
  if (rate && rate !== 1) audioConfig.speakingRate = rate;
  return {
    input: { text },
    voice: { languageCode: name.split('-').slice(0, 2).join('-'), name },
    audioConfig,
  };
}

// Характер голосов Chirp 3 HD (по описанию Google) — чтобы выбирать не вслепую.
export const CHIRP_TRAITS = {
  Achernar: 'мягкий', Achird: 'дружелюбный', Algenib: 'с хрипотцой', Algieba: 'плавный', Alnilam: 'уверенный',
  Aoede: 'лёгкий, воздушный', Autonoe: 'яркий', Callirrhoe: 'непринуждённый', Charon: 'спокойный, рассказчик',
  Despina: 'плавный', Enceladus: 'с придыханием', Erinome: 'чёткий', Fenrir: 'энергичный', Gacrux: 'зрелый',
  Iapetus: 'чёткий', Kore: 'уверенный, тёплый', Laomedeia: 'бодрый', Leda: 'молодой', Orus: 'твёрдый, низкий',
  Puck: 'бодрый', Pulcherrima: 'напористый', Rasalgethi: 'информативный', Sadachbia: 'живой', Sadaltager: 'знающий',
  Schedar: 'ровный', Sulafat: 'тёплый', Umbriel: 'непринуждённый', Vindemiatrix: 'нежный', Zephyr: 'яркий',
  Zubenelgenubi: 'разговорный',
};
const FAMILIES = [
  { re: /Chirp3-HD/, title: 'Chirp 3 HD', note: 'самые живые, как настоящий человек' },
  { re: /Chirp-HD/, title: 'Chirp HD', note: 'живые' },
  { re: /Studio/, title: 'Studio', note: 'дикторские, очень чёткие' },
  { re: /Neural2/, title: 'Neural2', note: 'чёткие, чуть «радийные»' },
  { re: /Wavenet/, title: 'WaveNet', note: 'классические' },
];

// Список голосов Google → для выбора: только испанский из Испании и качественные семейства. Чистая функция.
export function classifyVoices(list) {
  const out = [];
  for (const v of list || []) {
    const name = v && v.name;
    if (!name || !(v.languageCodes || []).includes('es-ES')) continue;
    const fi = FAMILIES.findIndex((f) => f.re.test(name));
    if (fi < 0) continue;
    const short = name.split('-').pop();
    const gender = v.ssmlGender === 'MALE' ? 'm' : 'f';
    const id = /Chirp3-HD/.test(name) ? short : name;
    const label = fi === 0 ? short : `${FAMILIES[fi].title} ${short}`;
    out.push({ id, name, short, label, gender, family: FAMILIES[fi].title, familyNote: FAMILIES[fi].note, trait: CHIRP_TRAITS[short] || '', order: fi });
  }
  return out.sort((a, b) => a.order - b.order || a.short.localeCompare(b.short));
}

export async function listGoogleVoices(key = cfg.key) {
  if (!key) throw new Error('Сначала вставьте ключ Google.');
  let res;
  try {
    res = await fetch(`${VOICES_URL}?languageCode=es-ES&key=${encodeURIComponent(key)}`);
  } catch (e) { throw new Error('Нет сети.'); }
  let body = null;
  try { body = await res.json(); } catch (e) { /* пусто */ }
  if (!res.ok) throw new Error(googleError(res.status, body));
  return classifyVoices((body && body.voices) || []);
}

export function ttsStatus() {
  return { ...lastUsed, error: lastError, engine: cfg.engine, hasKey: !!cfg.key, female: cfg.female, male: cfg.male, main: cfg.main, rate: cfg.rate };
}

function voiceFor(gender) {
  const g = gender || cfg.main;
  return g === 'm' ? cfg.male : cfg.female;
}

const cloudOn = () => cfg.engine === 'google' && !!cfg.key;

async function cacheGet(url) {
  try {
    if (typeof caches === 'undefined') return null;
    const res = await (await caches.open(TTS_CACHE)).match(url);
    return res ? res.blob() : null;
  } catch (e) { return null; }
}

// Кэш озвучки ограничен: самые старые фразы удаляются, чтобы не занимать память телефона.
export const TTS_CACHE_MAX = 500;
let putsSinceTrim = TTS_CACHE_MAX; // первая запись в сессии сразу проверяет размер

async function cachePut(url, blob) {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(TTS_CACHE);
    await cache.put(url, new Response(blob, { headers: { 'content-type': blob.type || 'audio/wav' } }));
    if (++putsSinceTrim >= 25) {
      putsSinceTrim = 0;
      const keys = await cache.keys(); // в порядке добавления
      for (const req of keys.slice(0, Math.max(0, keys.length - TTS_CACHE_MAX))) await cache.delete(req);
    }
  } catch (e) { /* кэш — необязателен */ }
}

function b64ToBlob(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'audio/wav' });
}

function googleError(status, body) {
  const reason = JSON.stringify(body || '');
  if (status === 400 && /API_KEY_INVALID|API key not valid/.test(reason)) return 'Неверный ключ Google. Проверьте его в Настройках.';
  if (status === 401 || /API keys are not supported|ACCESS_TOKEN_TYPE_UNSUPPORTED/.test(reason)) {
    return 'Этот ключ не подходит для озвучки: похоже, он из Google AI Studio (для Gemini). Нужен ключ из Google Cloud Console → APIs & Services → Credentials (начинается с AIza).';
  }
  if (status === 403 && /SERVICE_DISABLED|has not been used|disabled/i.test(reason)) return 'В проекте Google не включён Cloud Text-to-Speech API.';
  if (status === 403 && /billing/i.test(reason)) return 'В проекте Google не подключён платёжный аккаунт (нужен даже для бесплатного лимита).';
  if (status === 403) return 'Google отклонил запрос: проверьте ограничения ключа (сайт и API).';
  if (status === 429) return 'Превышен лимит запросов Google. Попробуйте позже.';
  return `Ошибка Google TTS (${status}). ${body?.error?.message || ''}`.trim();
}

// Синтез с кэшем. rate — скорость речи на стороне Google (естественнее, чем ускорять запись).
// Возвращает { blob, playRate } — playRate ≠ 1, если голос не принял speakingRate.
// store: false — не класть в кэш (реплики урока голосом не повторяются и вытеснили бы карточки).
async function synthesize(text, voiceId, rate = 1, store = true) {
  const r = rateUnsupported ? 1 : rate;
  const cacheUrl = `https://tts.cache/${googleVoiceName(voiceId)}/${r}/${encodeURIComponent(text)}`;
  const cached = await cacheGet(cacheUrl);
  if (cached) return { blob: cached, playRate: r === rate ? 1 : rate };
  const call = async (rr) => {
    let res;
    try {
      res = await fetch(`${GOOGLE_URL}?key=${encodeURIComponent(cfg.key)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(buildGoogleRequest(text, voiceId, rr)),
      });
    } catch (e) {
      throw new Error('Нет сети — озвучиваю голосом телефона.');
    }
    let body = null;
    try { body = await res.json(); } catch (e) { /* пусто */ }
    return { res, body };
  };
  let { res, body } = await call(r);
  if (res.status === 400 && r !== 1) {
    rateUnsupported = true;
    return synthesize(text, voiceId, rate, store);
  }
  if (!res.ok) throw new Error(googleError(res.status, body));
  if (!body || !body.audioContent) throw new Error('Google вернул пустой ответ.');
  const blob = b64ToBlob(body.audioContent);
  if (store) cachePut(cacheUrl, blob);
  return { blob, playRate: r === rate ? 1 : rate };
}

// ── Воспроизведение ──────────────────────────────────
let audio = null;
let playToken = 0;
let unlocked = false;
let unlockInstalled = false;

function audioEl() {
  if (!audio && typeof Audio !== 'undefined') {
    audio = new Audio();
    audio.preload = 'auto';
  }
  return audio;
}

// Короткая тишина (WAV), чтобы «разблокировать» звук на iPhone первым касанием:
// после этого фразы можно запускать и после загрузки из сети.
function silentWavUrl() {
  return URL.createObjectURL(pcmWav(new Int16Array(800)));
}

function pcmWav(samples) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  samples.forEach((x, i) => v.setInt16(44 + i * 2, x, true));
  return new Blob([buf], { type: 'audio/wav' });
}

// Короткие сигналы для урока без рук: на экран никто не смотрит, поэтому «слушаю» и «ошибка» слышно.
const CUES = { listen: [660, 880], heard: [880], error: [440, 330] };
function cueWav(kind) {
  const len = 1600; // 0,1 с при 16 кГц
  const notes = CUES[kind];
  const out = new Int16Array(notes.length * len);
  notes.forEach((f, k) => {
    for (let i = 0; i < len; i++) out[k * len + i] = Math.sin((2 * Math.PI * f * i) / 16000) * Math.sin((Math.PI * i) / len) * 9000;
  });
  return pcmWav(out);
}

function installUnlock() {
  if (typeof document === 'undefined' || unlockInstalled) return;
  unlockInstalled = true;
  const unlock = () => {
    if (unlocked) return;
    const a = audioEl();
    if (!a) return;
    unlocked = true;
    a.src = silentWavUrl();
    a.play().catch(() => { unlocked = false; });
  };
  document.addEventListener('pointerdown', unlock, { capture: true });
  document.addEventListener('keydown', unlock, { capture: true });
}

function playBlob(blob, playRate, token) {
  return new Promise((resolve) => {
    const a = audioEl();
    if (!a || token !== playToken) { resolve(); return; }
    const url = URL.createObjectURL(blob);
    const done = () => { a.onended = null; a.onerror = null; URL.revokeObjectURL(url); resolve(); };
    a.onended = done;
    a.onerror = done;
    a.src = url;
    a.playbackRate = playRate || 1;
    a.preservesPitch = true;
    a.webkitPreservesPitch = true;
    setAudioSession('playback'); // после микрофона iPhone иначе играет тихо, «в трубку»
    a.play().catch(done);
  });
}

// Воспроизведение, которое stopAll() завершает сразу (обычный playBlob после остановки так и остаётся ждать).
let stopHook = null;
function untilStopped(promise) {
  return Promise.race([promise, new Promise((r) => { stopHook = r; })]);
}

function stopAll() {
  playToken++;
  if (stopHook) { stopHook(); stopHook = null; }
  if (audio) { audio.pause(); audio.onended = null; }
  if (deviceSpeakAvailable()) speechSynthesis.cancel();
}

export function canSpeak() {
  return cloudOn() || deviceSpeakAvailable();
}

export function stopSpeaking() {
  stopAll();
}

export function ttsLastError() {
  return lastError;
}

function deviceSpeak(text, lang, opts) {
  if (!deviceSpeakAvailable()) return false;
  speechSynthesis.cancel();
  const u = deviceUtterance(text, lang, opts);
  lastUsed = { engine: 'device', voice: (u.voice && u.voice.name) || 'системный' };
  setAudioSession('playback');
  speechSynthesis.speak(u);
  return true;
}

// Озвучить фразу. opts.slow — медленнее; opts.gender — 'f' | 'm' (голос персонажа).
export async function speak(text, lang = 'es-ES', opts = {}) {
  stopAll();
  const token = playToken;
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (cloudOn() && lang.startsWith('es')) {
    try {
      const voice = opts.voice || voiceFor(opts.gender);
      const { blob, playRate } = await synthesize(clean, voice, opts.slow ? SLOW_RATE : (opts.rate || cfg.rate));
      lastError = '';
      lastUsed = { engine: 'google', voice: googleVoiceName(voice) };
      await playBlob(blob, playRate, token);
      return true;
    } catch (e) {
      lastError = e.message;
      if (token !== playToken) return false;
    }
  }
  return deviceSpeak(clean, lang, opts);
}

// Озвучить и дождаться конца фразы (нужно, чтобы микрофон включался только после голоса).
export async function speakAndWait(text, lang = 'es-ES', opts = {}) {
  const ok = await speak(text, lang, opts);
  if (!ok || !deviceSpeakAvailable()) return ok;
  const started = Date.now();
  // Голос телефона говорит асинхронно: ждём, пока закончит (не дольше 30 с).
  while (speechSynthesis.speaking && Date.now() - started < 30000) {
    await new Promise((r) => setTimeout(r, 150));
  }
  return ok;
}

export async function playCue(kind) {
  stopAll();
  await untilStopped(playBlob(cueWav(kind), 1, playToken));
}

// Голос телефона: сказать кусок на его языке и дождаться конца. onend на iPhone приходит не всегда, поэтому есть предел.
function deviceSayPart(part) {
  if (!deviceSpeakAvailable()) return Promise.resolve();
  const u = new SpeechSynthesisUtterance(part.text);
  u.lang = part.lang === 'ru' ? 'ru-RU' : 'es-ES';
  const v = part.lang === 'ru' ? speechSynthesis.getVoices().find((x) => /^ru/i.test(x.lang || '')) : currentVoice();
  if (v) u.voice = v;
  u.rate = voiceRate;
  setAudioSession('playback');
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 3000 + u.text.length * 150);
    u.onend = u.onerror = () => { clearTimeout(t); resolve(); };
    speechSynthesis.speak(u);
  });
}

// Реплика урока: куски { lang, text }, каждый — своим произношением, голос один и тот же.
// from — с какого куска начать, onPart(i) — какой звучит сейчас (по нему урок продолжается после паузы).
// Возвращает true, если договорили до конца, и false, если остановили.
export async function speakParts(parts, { from = 0, onPart } = {}) {
  stopAll();
  const token = playToken;
  const id = voiceFor();
  const jobs = [];
  lastError = '';
  const synth = (p) => synthesize(p.text, p.lang === 'ru' ? russianVoiceName(id, cfg.main) : id, cfg.rate, false);
  const start = (i) => {
    const p = parts[i];
    if (!p || jobs[i] || !cloudOn()) return;
    // Одна осечка сети не должна посреди урока сменить голос на телефонный.
    jobs[i] = synth(p).catch(() => new Promise((r) => { setTimeout(r, 700); }).then(() => synth(p)));
    jobs[i].catch(() => {});
  };
  for (let i = from; i < parts.length; i++) {
    if (onPart) onPart(i);
    // Следующие куски готовим заранее, чтобы между языками не было пауз.
    for (let k = i; k < i + 3; k++) start(k);
    if (jobs[i]) {
      try {
        const got = await untilStopped(jobs[i]);
        if (token !== playToken) return false;
        await untilStopped(playBlob(got.blob, got.playRate, token));
        if (token !== playToken) return false;
        continue;
      } catch (e) {
        if (token !== playToken) return false;
        lastError = e.message;
      }
    }
    await untilStopped(deviceSayPart(parts[i]));
    if (token !== playToken) return false;
  }
  return true;
}

// Озвучить диалог: у каждого персонажа свой голос (первый — основной, второй — противоположный пол).
export async function speakSequence(lines, lang = 'es-ES', opts = {}) {
  stopAll();
  const token = playToken;
  const speakers = [];
  const slot = (speaker) => {
    let i = speakers.indexOf(speaker || '');
    if (i === -1) { speakers.push(speaker || ''); i = speakers.length - 1; }
    return i % 2;
  };
  if (cloudOn()) {
    try {
      // Первую реплику запрашиваем сразу, следующие — пока звучит предыдущая.
      const other = cfg.main === 'f' ? 'm' : 'f';
      const rate = opts.slow ? SLOW_RATE : cfg.rate;
      const jobs = lines.map((l) => () => synthesize(l.es, voiceFor(slot(l.speaker) === 0 ? cfg.main : other), rate));
      const start = (i) => { const p = jobs[i](); p.catch(() => {}); return p; };
      let next = jobs.length ? start(0) : null;
      for (let i = 0; i < jobs.length; i++) {
        const { blob, playRate } = await next;
        next = i + 1 < jobs.length ? start(i + 1) : null;
        if (token !== playToken) return;
        await playBlob(blob, playRate, token);
        if (token !== playToken) return;
      }
      lastError = '';
      return;
    } catch (e) {
      lastError = e.message;
      if (token !== playToken) return;
    }
  }
  if (!deviceSpeakAvailable()) return;
  speechSynthesis.cancel();
  speakers.length = 0;
  for (const line of lines) {
    speechSynthesis.speak(deviceUtterance(line.es, lang, opts, slot(line.speaker) === 0 ? 1.05 : 0.8));
  }
}

// Только испанские фрагменты текста (для озвучки ответов наставника, где русский вперемешку с испанским).
export function spanishSegments(text) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ');
  const re = /[¿¡"«]?[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9'’]*(?:[ ,;:\-–]+[¿¡"«]?[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9][A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9'’]*)*[.!?…»"]*/g;
  return (plain.match(re) || [])
    .map((s) => s.replace(/[\s,;:\-–]+$/, '').trim())
    .filter((s) => s.split(/\s+/).length >= 2 || /[áéíóúñ¿¡]/i.test(s));
}

export async function initVoice() {
  preferredVoiceURI = (await getSetting('voiceURI')) || null;
  const r = Number(await getSetting('voiceRate'));
  voiceRate = r > 0 ? r : 1;
  cfg.engine = (await getSetting('ttsEngine')) || 'google'; // без ключа всё равно звучит голос телефона
  cfg.key = ((await getSetting('googleTtsKey')) || '').trim();
  cfg.female = (await getSetting('googleVoiceF')) || 'Kore';
  cfg.male = (await getSetting('googleVoiceM')) || 'Charon';
  cfg.main = (await getSetting('googleVoiceMain')) || 'f';
  cfg.rate = voiceRate;
  rateUnsupported = false;
  installUnlock();
}
