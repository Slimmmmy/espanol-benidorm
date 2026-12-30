import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareMic, setAudioSession } from '../js/asr.js';

// Как в WebKit (MediaDevices.cpp): в режиме 'playback' getUserMedia отклоняется, хотя доступ разрешён.
test('prepareMic: после озвучки на iPhone микрофон открывается', async () => {
  const audioSession = { type: 'auto' };
  let opened = 0;
  let stopped = 0;
  const nav = {
    audioSession,
    mediaDevices: {
      getUserMedia: async () => {
        if (!['auto', 'play-and-record'].includes(audioSession.type)) throw Object.assign(new Error('category'), { name: 'InvalidStateError' });
        opened++;
        return { getTracks: () => [{ stop: () => { stopped++; } }] };
      },
    },
  };
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
  globalThis.window = {};
  // База с одним ключом Google: этого хватает, чтобы выбрать распознавание через микрофон браузера.
  const reply = (result) => { const r = { result }; queueMicrotask(() => r.onsuccess()); return r; };
  globalThis.indexedDB = { open: () => reply({ transaction: () => ({ objectStore: () => ({ get: (key) => reply(key === 'googleTtsKey' ? { key, value: 'k' } : undefined) }) }) }) };
  setAudioSession('playback');
  await prepareMic();
  await prepareMic(); // пауза → «Продолжить»
  assert.deepEqual([opened, stopped, audioSession.type], [2, 2, 'playback']);
});
