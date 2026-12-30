import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitByLang, speakable, russianVoiceName, normalizeParts, isChoppy } from '../js/tts.js';
import { createVad } from '../js/asr.js';
import { newLesson, addAnswer, applyTurn, isLessonPassed, sayHtml, questionPart, packLesson, unpackLesson, WRAP_AFTER } from '../js/voicelesson.js';

const STEP = { id: 'l1', title: 'ser', topic: 'ser и estar', points: ['а', 'б', 'в'] };
const turn = (o) => ({ check: 'none', mistake: { wrong: '', right: '', topic: '' }, point: 1, say: [{ lang: 'ru', text: 'Скажи.' }], listen: 'es', end: false, ...o });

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

test('ответ расслышан на двух языках: учитель видит оба, на экране тот, который он понял', () => {
  const l = newLesson(STEP);
  applyTurn(l, turn());
  addAnswer(l, { es: 'muy bien', ru: 'мой Бен' });
  assert.equal(l.history.at(-1).content, '[es] muy bien\n[ru] мой Бен');
  assert.equal(l.history.at(-1).text, 'muy bien');
  applyTurn(l, turn({ heard: 'es', check: 'correct' }));
  addAnswer(l, { es: 'ni es naio', ru: 'не знаю' });
  applyTurn(l, turn({ heard: 'ru' }));
  assert.deepEqual(l.history.filter((m) => m.role === 'user').map((m) => m.text), ['muy bien', 'не знаю']);
  assert.equal(l.history[3].content, '[es] ni es naio\n[ru] не знаю'); // история запроса не меняется: кэш
  addAnswer(l, { es: '', ru: 'повтори' });
  assert.equal(l.history.at(-1).content, 'повтори');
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
  addAnswer(l, { es: 'yo es Nik' });
  const m = applyTurn(l, turn({ check: 'wrong', point: 9, mistake: { wrong: 'yo es Nik', right: 'Soy Nik', topic: '' } }));
  assert.deepEqual(m, { wrong: 'yo es Nik', right: 'Soy Nik', topic: 'ser и estar' });
  assert.equal(l.point, 3);
  addAnswer(l, { ru: 'а почему' });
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
  for (let i = 0; i < WRAP_AFTER; i++) addAnswer(l, { es: 'sí' });
  assert.equal(l.history[0].content, 'sí');
  assert.match(l.history.at(-1).content, /подведи итог/);
  assert.equal(l.history.at(-1).text, 'sí');
});

test('sayHtml: испанское помечено, HTML экранирован', () => {
  assert.equal(sayHtml([{ lang: 'ru', text: 'Это.' }, { lang: 'es', text: 'Soy <b>.' }]), 'Это. <span class="tb-es" lang="es">Soy &lt;b&gt;.</span>');
});

const ru = (text) => ({ lang: 'ru', text });
const es = (text) => ({ lang: 'es', text });

test('normalizeParts: законченные фразы, соседние на одном языке склеены', () => {
  assert.deepEqual(normalizeParts([ru('есть два слова:'), es('muy'), es('mucho'), ru('Первое не меняется'), ru('Теперь ты.')]),
    [ru('Есть два слова.'), es('Muy. Mucho.'), ru('Первое не меняется. Теперь ты.')]);
  assert.deepEqual(normalizeParts([ru('Нe меняется'), es('сuando')]), [ru('Не меняется.'), es('Cuando.')]); // буквы чужого алфавита
  assert.deepEqual(normalizeParts([ru(' — '), null]), []);
});

test('isChoppy: ловит смешанные фразы и обрывки', () => {
  assert.equal(isChoppy([ru('Muy ставим перед прилагательным: muy caro, а mucho — нет.')]), true);
  assert.equal(isChoppy([es('Muy caro'), ru('а не'), es('mucho caro')]), true);
  assert.equal(isChoppy([ru('Есть два слова.'), es('Muy. Mucho.'), ru('Верно!')]), false);
  assert.equal(isChoppy([ru('Hola, buenos días.')]), true); // язык указан неверно
});

test('пауза: вопрос — последняя русская фраза; урок переживает перезапуск', () => {
  assert.equal(questionPart([ru('а'), es('b'), ru('Скажи.'), es('c')]), 2);
  assert.equal(questionPart([es('b')]), 0);
  const l = newLesson({ ...STEP, id: 'l16' });
  applyTurn(l, turn());
  addAnswer(l, { es: 'muy bien' });
  l.part = 1;
  const back = unpackLesson(JSON.parse(JSON.stringify(packLesson(l))));
  assert.deepEqual([back.history, back.part, back.step.id], [l.history, 1, 'l16']);
  assert.equal(back.step.points.length, 5);
  assert.equal(unpackLesson({ stepId: 'нет', history: [] }), null);
});
