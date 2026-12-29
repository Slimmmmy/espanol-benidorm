import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phraseOf, thinkSeconds, checkPhrase, suggestGrade } from '../js/phrases.js';
import { pickCardType } from '../js/exercises.js';

const w = { es: 'la tienda', ru: 'магазин', example: 'La tienda abre a las diez.', exampleRu: 'Магазин открывается в десять.', reps: 2 };
const ph = phraseOf(w);
const res = (heard, card = w) => checkPhrase(card, phraseOf(card), heard).result;

test('phraseOf: пример с переводом, иначе само выражение', () => {
  assert.deepEqual(ph, { es: w.example, ru: w.exampleRu });
  assert.equal(phraseOf({ ...w, exampleRu: '' }), null);
  assert.equal(phraseOf({ ...w, example: 'Hoy hace mucho calor.' }), null); // слова в примере нет
  assert.deepEqual(phraseOf({ es: '¿me pone un café?', ru: 'можно мне кофе?' }), { es: '¿me pone un café?', ru: 'можно мне кофе?' });
  assert.equal(phraseOf({ kind: 'fix', es: 'Voy a la playa', ru: 'x' }), null);
});

test('checkPhrase: цифры и время от распознавателя равны словам', () => {
  assert.equal(res('la tienda abre a las diez'), 'ok');
  assert.equal(res('La tienda abre a las 10:00.'), 'ok');
  assert.equal(res('la tienda abre a las 10'), 'ok');
});

test('checkPhrase: одно неверное слово — почти, и оно отмечено', () => {
  const r = checkPhrase(w, ph, 'la tienda abro a las diez');
  assert.equal(r.result, 'close');
  assert.deepEqual(r.tokens.filter((t) => !t.ok).map((t) => t.w), ['abre']);
});

test('checkPhrase: лишнее слово не «верно», другая формулировка с нужным словом — почти, чужая фраза — неверно', () => {
  assert.equal(res('la tienda no abre a las diez'), 'close');
  const r = checkPhrase(w, ph, 'a las diez está abierta la tienda');
  assert.equal(r.result, 'close');
  assert.ok(r.note);
  assert.equal(res('no me acuerdo'), 'wrong');
  assert.equal(res(''), 'wrong');
});

test('checkPhrase: местоимение можно опустить или добавить', () => {
  const c = { es: 'vivir', ru: 'жить', example: 'Yo vivo en Benidorm.', exampleRu: 'Я живу в Бенидорме.' };
  const p = { es: c.example, ru: c.exampleRu };
  assert.equal(checkPhrase(c, p, 'vivo en Benidorm').result, 'ok');
  assert.ok(checkPhrase(c, p, 'vivo en Benidorm').tokens.every((t) => t.ok));
  assert.equal(checkPhrase(c, { ...p, es: 'Vivo en Benidorm.' }, 'yo vivo en Benidorm').result, 'ok');
});

test('оценка: долго — «Трудно»; время в пределах 6–12 секунд', () => {
  assert.equal(suggestGrade('ok', false), 'good');
  assert.equal(suggestGrade('ok', true), 'hard');
  assert.equal(suggestGrade('close', false), 'hard');
  assert.equal(suggestGrade('wrong', false), 'again');
  assert.ok(thinkSeconds(ph) >= 6 && thinkSeconds(ph) <= 12);
});

test('pickCardType: знакомое слово чаще вслух, новое — нет, без голоса — нет', () => {
  const caps = { asr: true, tts: true, phrase: true };
  assert.equal(pickCardType(w, caps, 'mixed', () => 0.1), 'phrase');
  assert.equal(pickCardType(w, { ...caps, phrase: false }, 'mixed', () => 0.1), 'speak');
  assert.equal(pickCardType({ ...w, reps: 0 }, caps, 'mixed', () => 0.1), 'ru-es');
  for (const r of [0, 0.3, 0.6, 0.99]) assert.ok(!['phrase', 'speak'].includes(pickCardType(w, { tts: true, phrase: true }, 'mixed', () => r)));
});
