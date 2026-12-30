import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitByLang, speakable, russianVoiceName } from '../js/tts.js';
import { createVad, buildSttRequest } from '../js/asr.js';
import { newLesson, addAnswer, applyTurn, isLessonPassed, sayHtml, WRAP_AFTER } from '../js/voicelesson.js';

const STEP = { id: 'l1', title: 'ser', topic: 'ser и estar', points: ['а', 'б', 'в'] };
const turn = (o) => ({ check: 'none', mistake: { wrong: '', right: '', topic: '' }, point: 1, say: 'Скажи.', listen: 'es', end: false, ...o });

test('splitByLang: кириллица и латиница — разными кусками, текст не теряется', () => {
  const s = 'Скажи так: «¿Dónde está la playa?» Теперь ты: окончание -amos.';
  const parts = splitByLang(s);
  assert.equal(parts.map((p) => p.text).join(''), s);
  assert.deepEqual(parts.map((p) => p.lang), ['ru', 'es', 'ru', 'es']);
  assert.equal(speakable(parts[1].text), '¿Dónde está la playa?');
  assert.equal(speakable(parts[3].text), 'amos.');
  assert.equal(speakable('«ser». '), 'ser.');
  assert.deepEqual(splitByLang(''), []);
  assert.deepEqual(splitByLang('¡Hola!'), [{ lang: 'es', text: '¡Hola!' }]);
});

test('russianVoiceName: тот же голос Chirp, иначе голос того же пола', () => {
  assert.equal(russianVoiceName('Leda'), 'ru-RU-Chirp3-HD-Leda');
  assert.equal(russianVoiceName('es-ES-Studio-C', 'm'), 'ru-RU-Chirp3-HD-Charon');
  assert.equal(russianVoiceName('', 'f'), 'ru-RU-Chirp3-HD-Kore');
});

test('buildSttRequest: второй язык ответа', () => {
  assert.deepEqual(buildSttRequest('x', 'es-ES', '', 'command_and_search', ['ru-RU']).config.alternativeLanguageCodes, ['ru-RU']);
  assert.equal(buildSttRequest('x').config.alternativeLanguageCodes, undefined);
});

test('VAD adaptive: вода, включённая посреди записи, не считается речью', () => {
  const run = (adaptive) => {
    const v = createVad({ silenceMs: 2200, noSpeechMs: 20000, maxMs: 30000, adaptive });
    const feed = (f, n) => { let st; for (let i = 0; i < n; i++) { st = v.push(f(i), 100); if (st === 'done' || st === 'max') return st; } return st; };
    feed(() => 0.003, 10);
    feed((i) => (i % 4 ? 0.12 : 0.004), 20); // речь со слогами
    return feed(() => 0.04, 290);            // ровный шум воды
  };
  assert.equal(run(true), 'done');
  assert.equal(run(false), 'max');
});

test('applyTurn: счёт, ошибки и пункт плана', () => {
  const l = newLesson(STEP);
  assert.equal(applyTurn(l, turn({ check: 'correct' })), null); // первая реплика — оценивать нечего
  assert.equal(l.answers, 0);
  addAnswer(l, 'yo es Nik');
  const m = applyTurn(l, turn({ check: 'wrong', point: 9, mistake: { wrong: 'yo es Nik', right: 'Soy Nik', topic: '' } }));
  assert.deepEqual(m, { wrong: 'yo es Nik', right: 'Soy Nik', topic: 'ser и estar' });
  assert.equal(l.point, 3);
  addAnswer(l, 'а почему');
  applyTurn(l, turn({ point: 1 }));
  assert.deepEqual([l.answers, l.correct, l.point], [1, 0, 3]);
});

test('isLessonPassed: нужен конец урока, весь план и 70%', () => {
  const l = { ...newLesson(STEP), ended: true, point: 3, answers: 10, correct: 7 };
  assert.equal(isLessonPassed(l), true);
  assert.equal(isLessonPassed({ ...l, ended: false }), false);
  assert.equal(isLessonPassed({ ...l, point: 2 }), false);
  assert.equal(isLessonPassed({ ...l, answers: 5, correct: 5 }), false);
  assert.equal(isLessonPassed({ ...l, correct: 6 }), false);
});

test('addAnswer: в долгом уроке просим подводить итог, на экране пометки нет', () => {
  const l = newLesson(STEP);
  for (let i = 0; i < WRAP_AFTER; i++) addAnswer(l, 'sí');
  assert.equal(l.history[0].content, 'sí');
  assert.match(l.history.at(-1).content, /подведи итог/);
  assert.equal(l.history.at(-1).text, 'sí');
});

test('sayHtml: испанское помечено, HTML экранирован', () => {
  assert.equal(sayHtml('Это soy <b>'), 'Это <span class="tb-es" lang="es">soy &lt;b&gt;</span>');
});
