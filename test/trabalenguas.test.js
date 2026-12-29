import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TWISTERS, LEVELS, CLEAN_GOAL, twisterText, buildup, applyRun, isMastered, nextTwister, mergeTwisters } from '../js/trabalenguas.js';
import { mergeSettings } from '../js/merge.js';

test('каждая скороговорка заполнена, id не повторяются, идут от простых к сложным', () => {
  assert.equal(new Set(TWISTERS.map((t) => t.id)).size, TWISTERS.length);
  for (const t of TWISTERS) {
    assert.ok(t.ru && t.tip && t.sound && LEVELS[t.level], t.id);
    assert.match(t.src, /^https:\/\//);
    assert.ok(t.parts.length >= 2, t.id);
    assert.doesNotMatch(twisterText(t), /[а-яё]|\s{2}/i, t.id);
  }
  const lv = TWISTERS.map((t) => t.level);
  assert.deepEqual(lv, lv.slice().sort());
});

test('buildup собирает фразу с конца до целой', () => {
  const t = TWISTERS.find((x) => x.id === 'tigres');
  assert.deepEqual(buildup(t), ['en un trigal.', 'tragaban trigo en un trigal.', twisterText(t)]);
});

test('лучшее время считается только по чистым подходам', () => {
  let p = applyRun({}, 'tito', { clean: false, ms: 3000 }, 1);
  assert.deepEqual(p.tito, { tries: 1, clean: 0, best: 0, at: 1 });
  p = applyRun(p, 'tito', { clean: true, ms: 6000 }, 2);
  p = applyRun(p, 'tito', { clean: true, ms: 7000 }, 3);
  assert.deepEqual(p.tito, { tries: 3, clean: 2, best: 6000, at: 3 });
  assert.equal(isMastered(p.tito), false);
});

test('nextTwister: следующая неосвоенная, затем самая давняя', () => {
  assert.equal(nextTwister({}).id, TWISTERS[0].id);
  assert.equal(nextTwister({}, TWISTERS[0].id).id, TWISTERS[1].id);
  assert.equal(nextTwister({}, TWISTERS.at(-1).id).id, TWISTERS[0].id);
  const all = Object.fromEntries(TWISTERS.map((t, i) => [t.id, { clean: CLEAN_GOAL, at: 100 - i }]));
  assert.equal(nextTwister(all).id, TWISTERS.at(-1).id);
});

test('синхронизация объединяет прогресс двух устройств', () => {
  const a = { tito: { tries: 3, clean: 1, best: 0, at: 5 }, coco: { tries: 1, clean: 1, best: 4000, at: 1 } };
  const b = { tito: { tries: 2, clean: 2, best: 5000, at: 4 } };
  assert.deepEqual(mergeTwisters(a, b).tito, { tries: 3, clean: 2, best: 5000, at: 5 });
  assert.deepEqual(mergeSettings({ twisters: a }, { twisters: b }).twisters.coco, a.coco);
});
