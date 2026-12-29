import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCENES, dailyScene, retryTargets, targetUsed, countWords } from '../js/roleplay.js';

test('dailyScene: сначала несыгранные, потом самая давняя', () => {
  assert.equal(dailyScene([]).id, SCENES[0].id);
  assert.equal(dailyScene([{ scene: SCENES[0].id, date: 5 }]).id, SCENES[1].id);
  const all = SCENES.map((s, i) => ({ scene: s.id, date: i === 4 ? 1 : 100 + i }));
  assert.equal(dailyScene(all).id, SCENES[4].id);
  assert.notEqual(dailyScene([...all, { scene: SCENES[4].id, date: 999 }]).id, SCENES[4].id);
});

test('retryTargets: до трёх разных фраз, без пустых', () => {
  assert.deepEqual(retryTargets([{ right: 'a' }, { right: 'a' }, { right: '' }, null, { right: 'b' }, { right: 'c' }, { right: 'd' }]), ['a', 'b', 'c']);
});

test('targetUsed: засчитывает фразу внутри длинной реплики', () => {
  assert.equal(targetUsed('¿Me puede dar una bolsa?', ['Hola, ¿me puede dar una bolsa, por favor?']), true);
  assert.equal(targetUsed('¿Me puede dar una bolsa?', ['Hola, buenos días']), false);
  assert.equal(countWords(['Hola, ¿qué tal?', 'Bien']), 4);
});
