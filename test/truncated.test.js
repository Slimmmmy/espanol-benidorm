// Оборванные ответы модели: неполное не должно выдаваться за полное.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Минимальная IndexedDB: только чтение настроек.
const settings = { apiKey: 'test' };
globalThis.indexedDB = {
  open() {
    const req = {};
    const get = (key) => {
      const r = {};
      queueMicrotask(() => { r.result = key in settings ? { key, value: settings[key] } : undefined; r.onsuccess(); });
      return r;
    };
    queueMicrotask(() => { req.result = { transaction: () => ({ objectStore: () => ({ get }) }) }; req.onsuccess(); });
    return req;
  },
};

const C = await import('../js/claude.js');
const { isTheoryComplete } = await import('../js/textbook.js');
const { normalizeReading } = await import('../js/reader.js');
const { convoText, reviewCardHtml, mistakesFromConvo } = await import('../js/convo.js');

let replies = [];
let limits = [];
const reply = (text, stop = 'end_turn') => ({ ok: true, status: 200, json: async () => ({ stop_reason: stop, content: [{ type: 'text', text }] }) });
globalThis.fetch = async (url, opts) => { limits.push(JSON.parse(opts.body).max_tokens); return replies.length > 1 ? replies.shift() : replies[0]; };
// Ответ, оборванный сразу после marker (и в первый раз, и при повторе).
const cutAfter = (obj, marker) => {
  const s = JSON.stringify(obj);
  assert.ok(s.includes(marker));
  replies = [reply(s.slice(0, s.indexOf(marker) + marker.length), 'max_tokens')];
};
beforeEach(() => { replies = []; limits = []; });

const THEORY = {
  intro: 'Введение',
  sections: [{ heading: 'Р1', text: 'Т1', examples: [{ es: 'Hola', ru: 'Привет', note: '' }] }],
  traps: [{ wrong: 'w1', right: 'r1', why: 'y1' }, { wrong: 'w2', right: 'r2', why: 'y2' }],
  nuances: ['n'], dialogue: { setting: 's', lines: [{ speaker: 'A', es: 'Hola', ru: 'Привет' }] },
  words: [{ es: 'el pan', ru: 'хлеб', example: '', exampleRu: '' }], summary: ['s1', 's2'],
};
const ex = (n) => ({ stage: 'узнать', type: 'choice', prompt: `P${n}`, options: ['a', 'b'], answer: 1, expected: '', why: 'W', topic: 'ser и estar' });
const STEP = { topic: 'ser и estar', title: 'ser' };

test('обрыв в первый раз, полный повтор: результат полный, повтор — с максимальным лимитом', async () => {
  replies = [reply('{"intro":"Вв', 'max_tokens'), reply(JSON.stringify(THEORY))];
  const t = await C.generateTheory('план', {});
  assert.deepEqual(t, THEORY);
  assert.ok(isTheoryComplete(t));
  assert.deepEqual(limits, [6000, C.MAX_OUTPUT_TOKENS]);
});

test('теория: оборванная помечена, недописанная ловушка убрана, в кэш не годится', async () => {
  cutAfter(THEORY, '"wrong":"w2"');
  const t = await C.generateTheory('план', {});
  assert.equal(t.incomplete, true);
  assert.deepEqual(t.traps, [THEORY.traps[0]]);
  assert.equal(t.sections.length, 1);
  assert.equal(isTheoryComplete(t), false);
});

test('теория: обрыв внутри шпаргалки тоже виден; нет ни одного раздела → ошибка', async () => {
  cutAfter(THEORY, '"s1","s');
  assert.equal(isTheoryComplete(await C.generateTheory('план', {})), false);
  cutAfter(THEORY, '"intro":"Введ');
  await assert.rejects(C.generateTheory('план', {}), /оборвался/);
});

test('isTheoryComplete: узнаёт обрезанные уроки из старого кэша', () => {
  assert.equal(isTheoryComplete({ ...THEORY, createdAt: 1 }), true);
  const { summary, ...old } = THEORY;
  assert.equal(isTheoryComplete(old), false);
  assert.equal(isTheoryComplete(null), false);
});

test('упражнения: оборванный ответ → понятная ошибка, а не упражнение с выдуманным ключом', async () => {
  cutAfter({ exercises: [ex(1), ex(2)] }, '"P2","options":["a","b"]');
  await assert.rejects(C.generateTextbookExercises(STEP, 'план', null, {}), /оборвался/);
  await assert.rejects(C.generateLesson({}, 'ser'), /оборвался/);
});

test('проверка ответов: оборванный ответ → ошибка, верные ответы не становятся неверными', async () => {
  cutAfter({ results: [{ correct: true, comment: 'c1' }, { correct: true, comment: 'c2' }] }, '"c1"}');
  await assert.rejects(C.reviewLesson({ topic: 't', exercises: [ex(1), ex(2)] }, ['b', 'b']), /оборвался/);
  assert.deepEqual(limits, [2500, C.MAX_OUTPUT_TOKENS]);
});

test('проверка ключей: оборванная — применяется дописанное начало', async () => {
  const full = JSON.stringify({ exercises: [{ ok: false, answer: 0, expected: '', note: '' }, { ok: false, answer: 0, expected: '', note: '' }] });
  replies = [reply(JSON.stringify({ exercises: [ex(1), ex(2)] })), reply(full.slice(0, full.lastIndexOf(',"expected"')), 'max_tokens')];
  const l = await C.generateTextbookExercises(STEP, 'план', null, {});
  assert.deepEqual(l.exercises.map((x) => x.answer), [0, 1]);
});

test('книга: пометка о неполноте сохраняется вместе со страницей', async () => {
  const page = { title: 'T', paragraphs: ['uno', 'dos'], translation: ['один', 'два'], summary: 's', words: [], grammar: [], level: 'A2' };
  cutAfter(page, '"один"');
  const r = normalizeReading(await C.readBookPage('img', [], ''));
  assert.equal(r.incomplete, true);
  assert.deepEqual(r.paragraphs, ['uno', 'dos']);
  assert.equal('incomplete' in normalizeReading(page), false);
  cutAfter(page, '"title":"T"');
  await assert.rejects(C.readBookPage('img', [], ''), /оборвался/);
});

test('переписка: недописанное сообщение убрано, неполнота видна в карточке и наставнику', async () => {
  const m = (n) => ({ from: 'me', text: `t${n}`, translation: '', verdict: 'error', corrected: `c${n}`, natural: '', explanation: '', topic: '' });
  const full = { app: 'WhatsApp', context: '', register: '', messages: [m(1), m(2)], slang: [], overall: 'o', tips: [], reply: { es: '', ru: '' } };
  cutAfter(full, '"corrected":"c2"');
  const r = await C.reviewConversation(['img']);
  assert.deepEqual(r.messages, [m(1)]);
  assert.equal(mistakesFromConvo(r).length, 1);
  assert.match(convoText(r), /не поместился целиком/);
  assert.match(reviewCardHtml(r), /не поместился целиком/);
  assert.doesNotMatch(reviewCardHtml(full), /не поместился целиком/);
  cutAfter(full, '"context":""');
  await assert.rejects(C.reviewConversation(['img']), /оборвался/);
});

test('память ученика: оборванный список не заменяет заметки', async () => {
  cutAfter({ notes: ['раз', 'два'], mistakes: [] }, '"раз"');
  await assert.rejects(C.extractMemory(['раз', 'два'], 'a', 'b'), /оборвался/);
});

test('обычный текст: обрыв после повтора отмечен в самом ответе', async () => {
  replies = [reply('Это потому, что', 'max_tokens')];
  assert.ok((await C.askAboutPage('texto', [{ role: 'user', content: '¿?' }])).endsWith(C.CUT_TEXT_NOTE));
  replies = [reply('Готово.')];
  assert.equal(await C.askAboutPage('texto', [{ role: 'user', content: '¿?' }]), 'Готово.');
});
