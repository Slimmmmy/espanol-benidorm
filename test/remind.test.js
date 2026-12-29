import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localParts, shouldSend, summarize, buildMessage, isPushEndpoint, toMinutes } from '../supabase/functions/remind/remind-core.mjs';
import { b64url, fromB64url } from '../js/notify.js';
import { pullRemote, putRow } from '../js/sync.js';

// 5 октября 2026, 06:40 UTC = 08:40 в Мадриде (летнее время, UTC+2)
const NOW = Date.UTC(2026, 9, 5, 6, 40);
const cfg = { morning: '08:30', evening: '20:30', eveningOn: true, tz: 'Europe/Madrid' };

test('местное время в часовом поясе ученика', () => {
  assert.deepEqual(localParts(NOW, 'Europe/Madrid'), { date: '2026-10-05', minutes: 8 * 60 + 40 });
  assert.equal(toMinutes('20:30'), 1230);
  assert.equal(toMinutes('x'), null);
});

test('утро: шлём один раз в окне после выбранного времени', () => {
  assert.equal(shouldSend('morning', cfg, {}, NOW), true);
  assert.equal(shouldSend('morning', cfg, { last_morning: '2026-10-05' }, NOW), false);
  assert.equal(shouldSend('morning', { ...cfg, morning: '09:00' }, {}, NOW), false);
  assert.equal(shouldSend('morning', { ...cfg, morning: '05:00' }, {}, NOW), false); // окно 3 часа прошло
  assert.equal(shouldSend('evening', cfg, {}, NOW), false);
  assert.equal(shouldSend('evening', { ...cfg, evening: '08:00', eveningOn: false }, {}, NOW), false);
});

test('сводка: карточки, серия, занимался ли сегодня', () => {
  const snap = {
    words: [{ reps: 2, due: NOW - 1 }, { reps: 1, due: NOW + 1e9 }, { es: 'nuevo' }, { es: 'otro' }],
    settings: { studyDays: ['2026-10-02', '2026-10-03', '2026-10-04'], maxNew: 1 },
  };
  const s = summarize(snap, NOW, 'Europe/Madrid');
  assert.deepEqual([s.due, s.fresh, s.streak, s.studiedToday, s.dailyLeft], [1, 1, 3, false, 5]);
  const done = summarize({ ...snap, settings: { ...snap.settings, 'activity-2026-10-05': { review: 4 } } }, NOW);
  assert.equal(done.studiedToday, true);
});

test('тексты уведомлений', () => {
  const m = buildMessage('morning', { due: 13, fresh: 1, streak: 5, dailyLeft: 5, studiedToday: false }, 0);
  assert.match(m.title, /Buenos días/);
  assert.match(m.body, /Серия: 5 дней/);
  assert.match(m.body, /14 карточек на сегодня/);
  assert.match(m.body, /Фраза дня/);
  assert.equal(buildMessage('evening', { studiedToday: true }), null);
  assert.match(buildMessage('evening', { studiedToday: false, streak: 2, due: 3 }).title, /Серия 2 дня под угрозой/);
  assert.match(buildMessage('test', {}).title, /работают/);
});

test('адрес push: только известные службы по https', () => {
  assert.equal(isPushEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(isPushEndpoint('https://fcm.googleapis.com/fcm/send/x'), true);
  for (const bad of ['http://web.push.apple.com/a', 'https://evilpush.apple.com.example.org/', 'https://xpush.apple.com/', 'https://web.push.apple.com:8443/', 'https://127.0.0.1/', '', undefined]) {
    assert.equal(isPushEndpoint(bad), false, String(bad));
  }
});

test('облако: чтение и запись через функции базы, сбой сети — понятный текст', async () => {
  const orig = globalThis.fetch;
  const cfg = { url: 'https://x', key: 'k', code: 'код' };
  const calls = [];
  try {
    globalThis.fetch = async (url, o) => { calls.push([url, JSON.parse(o.body)]); return new Response('null', { status: 200 }); };
    assert.equal(await pullRemote(cfg), null);
    await putRow(cfg, 'код:push', { a: 1 });
    assert.deepEqual(calls, [
      ['https://x/rest/v1/rpc/sync_get', { p_code: 'код' }],
      ['https://x/rest/v1/rpc/sync_put', { p_code: 'код:push', p_data: { a: 1 } }],
    ]);
    globalThis.fetch = async () => { throw new TypeError('Load failed'); };
    await assert.rejects(putRow(cfg, 'c', {}), /Нет связи с облаком/);
  } finally { globalThis.fetch = orig; }
});

test('base64url туда и обратно', () => {
  const bytes = Uint8Array.from([0, 251, 255, 62, 63, 1]);
  assert.equal(b64url(bytes), 'APv_Pj8B');
  assert.deepEqual([...fromB64url('APv_Pj8B')], [...bytes]);
});
