// Механика обучения: проверка ответов, карточки ошибок, порядок очереди, переход между уроками.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswer, checkExact, checkFix, genderFromArticle } from '../js/exercises.js';
import { makeFixCard, mistakesFromLesson } from '../js/mistakes.js';
import { buildQueue } from '../js/queue.js';
import { nextStep, recordResult, isDeferred } from '../js/textbook.js';
import { gradeLesson } from '../js/claude.js';
import { createVad, FREE_SPEECH } from '../js/asr.js';

const NOW = new Date(2026, 11, 29, 12).getTime();
const DAY = 86400000;

test('checkFix: повторить ошибочную фразу — не «верно»', () => {
  const card = { wrong: 'El concierto está a las diez.', es: 'El concierto es a las diez.' };
  assert.equal(checkFix(card, 'El concierto está a las diez'), 'wrong');
  assert.equal(checkFix(card, 'el concierto es a las diez'), 'ok');
  assert.equal(checkFix(card, 'El concierto es a la diez'), 'close');
  assert.equal(checkFix(card, ''), 'wrong');
});

test('checkFix: принимается любой из вариантов через «/»', () => {
  const card = { wrong: 'Vamos ir a Altea', es: 'Vamos a ir a Altea. / Vamos a Altea.' };
  assert.equal(checkFix(card, 'vamos a altea'), 'ok');
  assert.equal(checkFix(card, 'vamos a ir a altea'), 'ok');
});

test('другое окончание — другая форма, а не опечатка', () => {
  assert.equal(checkExact('comemos', 'comimos'), 'close');
  assert.equal(checkExact('Compramos', 'compramos'), 'ok');
  assert.equal(checkAnswer('la hermana', 'hermano'), 'close');
  assert.equal(checkAnswer('aparcamiento', 'aparcamento'), 'ok');
});

test('genderFromArticle: только существительное с артиклем', () => {
  assert.equal(genderFromArticle('la acera'), 'la');
  assert.equal(genderFromArticle('la verdad es que'), '');
  assert.equal(genderFromArticle('vale'), '');
});

test('ошибка в свободном ответе: карточка из фразы ученика, а не из чужого образца', () => {
  const lesson = { topic: 'ir a + инфинитив', exercises: [{ type: 'open', prompt: '?', expected: 'Voy a nadar con mis amigos en Altea.' }] };
  const said = 'quiero de comer pan';
  const [own] = mistakesFromLesson(lesson, [said], [{ correct: false, corrected: 'Quiero comer pan.', topic: 'Выбор слова (лексика)' }]);
  assert.equal(own.corrected, 'Quiero comer pan.');
  assert.equal(own.topic, 'Выбор слова (лексика)');
  assert.ok(makeFixCard(own));
  const [alien] = mistakesFromLesson(lesson, [said], [{ correct: false }]);
  assert.equal(makeFixCard(alien), null);
});

test('buildQueue: новые идут между повторениями, нерешаемые карточки скрыты', () => {
  const old = (id) => ({ id, s: 5, reps: 2, due: NOW - DAY, lastReview: NOW - 5 * DAY, firstReviewedAt: NOW - 9 * DAY });
  const words = [1, 2, 3, 4, 5, 6].map(old).concat([
    { id: 'n1', reps: 0, createdAt: 1 }, { id: 'n2', reps: 0, createdAt: 2 }, { id: 'n3', reps: 0, createdAt: 3 },
    { id: 'bad', kind: 'fix', wrong: 'quiero de comer pan', es: 'Voy a nadar con mis amigos en Altea.', reps: 0, createdAt: 0 },
  ]);
  assert.deepEqual(buildQueue(words, NOW).queue.map((w) => w.id), [1, 2, 3, 'n1', 4, 5, 6, 'n2', 'n3']);
});

test('nextStep: две неудачи не держат на месте, урок возвращается в конце', () => {
  let p = recordResult(null, 'l14', 5, 8);
  assert.equal(nextStep(p, 'A2-B1').id, 'l14');
  p = recordResult(p, 'l14', 4, 8);
  assert.equal(isDeferred(p.done.l14), true);
  assert.equal(nextStep(p, 'A2-B1').id, 'l15');
  p = recordResult(p, 'l14', 7, 8);
  assert.equal(isDeferred(p.done.l14), false);
});

test('gradeLesson: выбор варианта проверяет приложение, пропущенный ответ неверен', () => {
  const lesson = { exercises: [
    { type: 'choice', options: ['es', 'está'], answer: 1 }, { type: 'choice', options: ['es', 'está'], answer: 1 },
    { type: 'open', expected: 'x' }, { type: 'open', expected: 'x' },
  ] };
  const said = { correct: true, comment: '', corrected: '', topic: '' };
  const r = gradeLesson(lesson, ['está', 'es', 'otra', ''], { results: [{ ...said, correct: false }, said, said, said] });
  assert.deepEqual(r.results.map((x) => x.correct), [true, false, true, false]);
  assert.throws(() => gradeLesson(lesson, [], { results: [said] }));
});

test('свободная речь: пауза в 1,5 секунды не обрывает фразу', () => {
  const run = (opts) => {
    const v = createVad(opts);
    let st;
    for (let i = 0; i < 4; i++) st = v.push(0.001, 100);
    for (let i = 0; i < 10; i++) st = v.push(0.2, 100);
    for (let i = 0; i < 15; i++) { st = v.push(0.001, 100); if (st === 'done') break; }
    return st;
  };
  assert.equal(run(FREE_SPEECH), 'speech');
  assert.equal(run({}), 'done');
});
