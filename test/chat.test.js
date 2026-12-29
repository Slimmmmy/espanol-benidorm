// Отправка сообщений и скриншотов наставнику: настоящий js/chat.js целиком, подменены только браузер и сеть.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// ── Браузер ─────────────────────────────────────────
const db = { settings: new Map(), words: [], mistakes: [] };
let failStore = ''; // хранилище, запись в которое «ломается»
const request = (fn) => {
  const r = {};
  setTimeout(() => {
    try { r.result = fn(); if (r.onsuccess) r.onsuccess(); } catch (err) { r.error = err; if (r.onerror) r.onerror(); }
  });
  return r;
};
const store = (name) => {
  const write = (fn) => request(() => { if (failStore === name) throw new Error('хранилище недоступно'); return fn(); });
  return {
    get: (k) => request(() => structuredClone(db[name].get(k))),
    getAll: () => request(() => structuredClone([...db[name].values()])),
    put: (v) => write(() => { if (name === 'settings') db.settings.set(v.key, structuredClone(v)); else db[name].push(structuredClone(v)); }),
    add: (v) => write(() => { db[name].push(structuredClone(v)); }),
  };
};
globalThis.indexedDB = { open: () => request(() => ({ transaction: () => ({ objectStore: store }) })) };

const fakeEl = () => ({
  value: '', innerHTML: '', placeholder: '', hidden: false, on: {},
  addEventListener(type, fn) { this.on[type] = fn; }, querySelectorAll: () => [], focus() {}, click() {},
});
globalThis.document = {
  documentElement: {},
  createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,SHOT' }),
};
globalThis.createImageBitmap = async () => ({ width: 1170, height: 2532 });

// Экран чата: элементы живут, пока экран открыт; close() — ученик ушёл в другой раздел.
async function openChat() {
  const els = {};
  let open = true;
  const container = { innerHTML: '', querySelector: (s) => (open ? (els[s] ||= fakeEl()) : null) };
  await render(container);
  const $ = (id) => container.querySelector(id);
  return {
    $,
    close() { open = false; },
    async attach() { const f = $('#chat-file'); f.files = [{}]; f.onchange(); await until(() => $('#chat-shots').innerHTML.includes('cv-thumb')); },
    send() { return $('#chat-send').onclick(); },
  };
}
async function until(cond) {
  for (let i = 0; i < 200; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 5)); }
  assert.fail('не дождались');
}

// ── Claude ──────────────────────────────────────────
const REVIEW = {
  app: 'WhatsApp', context: 'Хозяин квартиры', register: 'на ты',
  messages: [{ from: 'me', text: 'El grifo es roto', translation: 'Кран сломан', verdict: 'error', corrected: 'El grifo está roto', natural: '', explanation: 'estar', topic: 'ser и estar' }],
  slang: [], overall: 'Хорошо.', tips: [], reply: { es: '', ru: '' },
};
const ok = () => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(REVIEW) }] }) });
let answer = ok;
const sent = [];
globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return answer(); };
const offline = () => { throw new TypeError('Failed to fetch'); };

const { render } = await import('../js/chat.js');
const history = () => (db.settings.get('chatHistory') || {}).value || [];

beforeEach(() => {
  db.settings.clear(); db.words.length = 0; db.mistakes.length = 0; sent.length = 0;
  db.settings.set('apiKey', { key: 'apiKey', value: 'test' });
  failStore = '';
  answer = ok;
});

test('ошибка отправки: подпись и скриншоты возвращаются, повтор не дублирует реплику', async () => {
  const chat = await openChat();
  await chat.attach();
  chat.$('#chat-input').value = 'это хозяин квартиры';
  answer = offline;
  await chat.send();

  assert.equal(chat.$('#chat-input').value, 'это хозяин квартиры');
  assert.match(chat.$('#chat-shots').innerHTML, /cv-thumb/);
  assert.match(chat.$('#chat-log').innerHTML, /Нет сети/);
  assert.deepEqual(history(), [], 'неотправленная реплика не должна попасть в историю');

  answer = ok;
  await chat.send();
  assert.deepEqual(history().map((m) => m.role), ['user', 'assistant']);
  assert.equal(history()[0].note, 'это хозяин квартиры');
  assert.equal(sent.at(-1).messages[0].content.at(-1).text, 'Контекст от ученика: это хозяин квартиры');
  assert.equal(chat.$('#chat-input').value, '');
  assert.doesNotMatch(chat.$('#chat-shots').innerHTML, /cv-thumb/);
});

test('ошибка, пока открыт другой раздел: подпись ждёт в поле при возвращении', async () => {
  const chat = await openChat();
  await chat.attach();
  chat.$('#chat-input').value = 'это врач';
  let fail;
  answer = () => new Promise((_, reject) => { fail = () => reject(new TypeError('Failed to fetch')); });
  const sending = chat.send();
  await until(() => fail);

  const back = await openChat(); // вернулись, пока разбор ещё идёт
  assert.match(back.$('#chat-log').innerHTML, /1 скриншот переписки.*это врач.*chat-typing/s);
  chat.close();
  back.close();
  fail();
  await sending;

  const again = await openChat();
  assert.equal(again.$('#chat-input').value, 'это врач');
  assert.match(again.$('#chat-shots').innerHTML, /cv-thumb/);
  answer = ok;
  await again.send();
  assert.equal(history().length, 2);
});

test('текст, набранный во время ожидания, не теряется при ошибке', async () => {
  const chat = await openChat();
  await chat.attach();
  chat.$('#chat-input').value = 'это соседка';
  answer = () => { chat.$('#chat-input').value = 'и ещё вопрос'; return offline(); };
  await chat.send();
  assert.equal(chat.$('#chat-input').value, 'это соседка и ещё вопрос');
  answer = ok;
  await chat.send();
});

test('разбор получен, но журнал ошибок не записался: разбор остаётся, скриншоты не возвращаются', async () => {
  const chat = await openChat();
  await chat.attach();
  failStore = 'mistakes';
  await chat.send();
  assert.equal(history().length, 2);
  assert.doesNotMatch(chat.$('#chat-shots').innerHTML, /cv-thumb/);
  assert.match(chat.$('#chat-log').innerHTML, /cv-card/);
});

// ── Обычные сообщения ───────────────────────────────
const says = (text) => () => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }) });

test('обычное сообщение: при ошибке текст возвращается, повтор не дублирует реплику', async () => {
  const chat = await openChat();
  chat.$('#chat-input').value = 'чем ser отличается от estar?';
  answer = offline;
  await chat.send();
  assert.equal(chat.$('#chat-input').value, 'чем ser отличается от estar?');
  assert.match(chat.$('#chat-log').innerHTML, /Нет сети/);
  assert.deepEqual(history(), []);

  answer = says('Смотри.');
  await chat.send();
  assert.deepEqual(history().map((m) => m.content), ['чем ser отличается от estar?', 'Смотри.']);
  assert.equal(chat.$('#chat-input').value, '');
  await until(() => sent.length === 3); // фоновое обновление памяти — чтобы не попало в следующий тест
});

test('обычное сообщение: ошибка, пока открыт другой раздел', async () => {
  const chat = await openChat();
  chat.$('#chat-input').value = 'hola';
  let fail;
  answer = () => new Promise((_, reject) => { fail = () => reject(new TypeError('Failed to fetch')); });
  const sending = chat.send();
  await until(() => fail);
  const back = await openChat();
  assert.match(back.$('#chat-log').innerHTML, /hola.*chat-typing/s);
  chat.close();
  fail();
  await sending;
  const again = await openChat();
  assert.equal(again.$('#chat-input').value, 'hola');
  answer = says('¡Hola!');
  await again.send();
  assert.equal(history().length, 2);
});
