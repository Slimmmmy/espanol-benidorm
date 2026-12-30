import { getSetting, setSetting, exportAll, getAllMistakes, replaceWordsPreservingIds, bulkReplaceMistakes, ensureWordUids } from './db.js';
import { mergeSnapshots } from './merge.js';

const SECRET_KEYS = ['apiKey', 'supabaseUrl', 'supabaseKey', 'syncCode', 'googleTtsKey', 'vapid', 'pushEndpoint', 'chatReviews', 'voiceLessons'];

export async function getSyncConfig() {
  return {
    url: ((await getSetting('supabaseUrl')) || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '').replace(/\/+$/, ''),
    key: (await getSetting('supabaseKey')) || '',
    code: (await getSetting('syncCode')) || '',
  };
}

// Запрос к облаку. Сбой сети (в Safari это «Load failed») превращаем в понятный текст.
export async function cloudFetch(url, options) {
  try { return await fetch(url, options); }
  catch (e) {
    throw new Error('Нет связи с облаком. Проверь интернет; если он есть, проверь Supabase URL в Настройках: база могла быть приостановлена или удалена.');
  }
}

// Таблица закрыта, строки доступны только через функции базы sync_get и sync_put по коду
// (supabase/migrations). Ключ идёт в apikey: новые ключи sb_publishable_… — не JWT.
async function rpc(cfg, fn, args, what) {
  const res = await cloudFetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Ошибка ${what} (${res.status}). Проверь Supabase URL и ключ в Настройках.`);
  return res;
}

export async function pullRemote(cfg) {
  return (await rpc(cfg, 'sync_get', { p_code: cfg.code }, 'чтения из облака')).json();
}

export async function pushRemote(cfg, data) {
  await rpc(cfg, 'sync_put', { p_code: cfg.code, p_data: data }, 'записи в облако');
}

export async function localSnapshot() {
  await ensureWordUids();
  const { settings, words } = await exportAll();
  const mistakes = await getAllMistakes();
  const clean = {};
  for (const [k, v] of Object.entries(settings || {})) {
    if (!SECRET_KEYS.includes(k)) clean[k] = v;
  }
  return { words, mistakes, settings: clean };
}

export async function applySnapshot(snap) {
  await replaceWordsPreservingIds(snap.words || []);
  await bulkReplaceMistakes(snap.mistakes || []);
  for (const [k, v] of Object.entries(snap.settings || {})) {
    if (!SECRET_KEYS.includes(k)) await setSetting(k, v);
  }
}

export async function syncNow() {
  const cfg = await getSyncConfig();
  if (!cfg.url || !cfg.key || !cfg.code) {
    throw new Error('Заполни Supabase URL, ключ и код синхронизации в Настройках.');
  }
  const remote = await pullRemote(cfg);
  const local = await localSnapshot();
  const merged = remote ? mergeSnapshots(local, remote) : local;
  await applySnapshot(merged);
  // Если в облаке уже ровно то же самое — не перезаписываем (экономит трафик и не трогает updated_at).
  if (!remote || stableJson(merged) !== stableJson(remote)) await pushRemote(cfg, merged);
  return merged;
}

// JSON с отсортированными ключами — для сравнения снимков независимо от порядка полей.
export function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v === undefined ? null : v);
}

// Фоновая синхронизация без гонок: одновременно идёт не больше одной; вызовы во время работы
// схлопываются в один повтор после её окончания.
let running = null;
let again = null;

async function runAuto() {
  try {
    const cfg = await getSyncConfig();
    if (cfg.url && cfg.key && cfg.code) await syncNow();
  } catch (e) {
    // тихо: офлайн или не настроено — приложение работает локально
  }
}

export function autoSync() {
  if (!running) {
    running = runAuto().finally(() => { running = null; });
    return running;
  }
  if (!again) {
    again = running.then(() => { again = null; return autoSync(); });
  }
  return again;
}

// Отдельные строки таблицы sync (например, «код:push» — подписка на напоминания). Пусто — null.
export async function getRow(cfg, code) {
  return pullRemote({ ...cfg, code });
}

export async function putRow(cfg, code, data) {
  await pushRemote({ ...cfg, code }, data);
}
