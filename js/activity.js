// Дневная активность (что и сколько сделано за день) + цель дня. Хранится в settings по ключу activity-YYYY-MM-DD.
import { getSetting, setSetting } from './db.js';
import { dayKey, recordStudyDay } from './stats.js';

export const activityKey = (ts = Date.now()) => `activity-${dayKey(ts)}`;

export async function recordActivity(kind, n = 1, now = Date.now()) {
  const key = activityKey(now);
  const a = (await getSetting(key)) || {};
  a[kind] = (a[kind] || 0) + n;
  await setSetting(key, a);
  // Любая практика продлевает серию, не только карточки.
  if (isPractice(a)) await recordStudyDay(now);
  // Сообщаем открытым экранам (полоска «Занятия», цель дня), что прогресс изменился.
  if (typeof window !== 'undefined' && window.dispatchEvent) window.dispatchEvent(new CustomEvent('es-activity', { detail: { kind } }));
  return a;
}

export async function getActivity(ts = Date.now()) {
  return (await getSetting(activityKey(ts))) || {};
}

// Слияние активности двух устройств: по каждому счётчику берём максимум (данные не задваиваются).
export function mergeActivity(a, b) {
  const out = { ...(b || {}) };
  for (const [k, v] of Object.entries(a || {})) out[k] = Math.max(v || 0, out[k] || 0);
  return out;
}

const PRACTICE_KINDS = ['lesson', 'assignment', 'roleplay', 'listening', 'dictation', 'speech', 'grammar', 'reading', 'story'];
const isPractice = (a) => PRACTICE_KINDS.some((k) => (a[k] || 0) > 0) || (a.chat || 0) >= 3;
export const REVIEW_GOAL = 20;

// Цель дня из трёх шагов: повторение, 5 слов, разговор.
export function dailyGoal({ queueLeft = 0, activity = {}, dailyAdded = 0, dailyTotal = 5 } = {}) {
  const reviewed = activity.review || 0;
  // Цель — заговорить, поэтому третий шаг засчитывает только разговор. Серию продлевает любая практика.
  const talked = (activity.roleplay || 0) > 0;
  const steps = [
    { id: 'review', title: 'Повторить карточки', hint: queueLeft > 0 ? `осталось ${queueLeft}` : `повторено ${reviewed}`, done: queueLeft === 0 || reviewed >= REVIEW_GOAL, hash: '#study' },
    { id: 'words', title: '5 новых слов', hint: `${dailyAdded}/${dailyTotal}`, done: dailyTotal > 0 && dailyAdded >= dailyTotal, hash: '#daily' },
    { id: 'practice', title: 'Разговор', hint: talked ? 'сделано' : 'сценка голосом с разбором', done: talked, hash: '#roleplay' },
  ];
  const done = steps.filter((s) => s.done).length;
  return { steps, done, total: steps.length, complete: done === steps.length };
}

// Последние n дней (по возрастанию) для графиков: [{ key, activity }].
export function lastNDays(getByKey, now, n) {
  const out = [];
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - (n - 1));
  for (let i = 0; i < n; i++) {
    const key = dayKey(d.getTime());
    out.push({ key, activity: getByKey(`activity-${key}`) || {} });
    d.setDate(d.getDate() + 1);
  }
  return out;
}
