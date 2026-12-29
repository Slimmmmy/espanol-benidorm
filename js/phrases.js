// Карточки-фразы вслух: видишь русскую фразу и говоришь её по-испански. Чистые функции (без DOM).
import { normalizeText } from './util.js';
import { makeCloze, diffWords } from './exercises.js';

const MAX_WORDS = 12;
const countWords = (s) => normalizeText(s).split(' ').filter(Boolean).length;

// Фраза для карточки: пример со словом и его перевод, а если примера нет — само выражение из трёх и более слов.
export function phraseOf(w) {
  if (!w || w.kind) return null;
  const es = String(w.example || '').trim();
  const ru = String(w.exampleRu || '').trim();
  const n = countWords(es);
  if (es && ru && n >= 3 && n <= MAX_WORDS && makeCloze(es, w.es)) return { es, ru };
  const own = countWords(w.es);
  if (w.ru && own >= 3 && own <= MAX_WORDS) return { es: String(w.es).trim(), ru: String(w.ru).trim() };
  return null;
}

// Сколько секунд есть, чтобы начать говорить: прочитать русскую фразу и собрать испанскую.
export function thinkSeconds(phrase) {
  return Math.min(12, Math.max(6, Math.round(4 + countWords(phrase.es) * 0.6)));
}

// Распознаватель пишет «a las 10:00», а в примере «a las diez»: приводим к одному виду.
const NUMBERS = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100, mil: 1000 };
// Подлежащее-местоимение в испанском можно и сказать, и опустить.
const PRONOUNS = new Set(['yo', 'nosotros', 'nosotras', 'vosotros', 'vosotras', 'ellos', 'ellas', 'usted', 'ustedes']);

const spoken = (s) => String(s || '').toLowerCase().replace(/(\d+):00\b/g, '$1')
  .split(/\s+/).filter(Boolean)
  .map((t) => { const n = NUMBERS[normalizeText(t)]; return n ? String(n) : t; })
  .filter((t) => !PRONOUNS.has(normalizeText(t)))
  .join(' ');

// Оценка сказанной фразы: 'ok' — всё прозвучало; 'close' — почти или другая формулировка; 'wrong'.
// tokens — слова эталона с отметкой, прозвучали ли они.
export function checkPhrase(word, phrase, heard) {
  const words = phrase.es.split(/\s+/).filter(Boolean);
  if (!normalizeText(heard)) return { result: 'wrong', note: '', tokens: words.map((w) => ({ w, ok: false })) };
  const want = spoken(phrase.es);
  const said = spoken(heard);
  const { tokens: marks, correct, total } = diffWords(want, said);
  const saidN = countWords(said);
  const score = total ? (2 * correct) / (total + saidN) : 0;
  let k = 0;
  const tokens = words.map((w) => (PRONOUNS.has(normalizeText(w)) ? { w, ok: true } : { w, ok: !!(marks[k++] || {}).ok }));
  if (correct === total && saidN === total) return { result: 'ok', note: '', tokens };
  const keyUsed = !!makeCloze(heard, word.es);
  if (score >= 0.7) return { result: 'close', note: '', tokens };
  if (keyUsed && score >= 0.3) return { result: 'close', note: 'Нужное слово есть, а фраза другая. Если смысл тот же, это тоже верный ответ: оценка за тобой.', tokens };
  return { result: 'wrong', note: '', tokens };
}

// Верно, но дольше отведённого времени — «Трудно»: в разговоре так долго не ждут.
export function suggestGrade(result, late) {
  if (result === 'ok') return late ? 'hard' : 'good';
  return result === 'close' ? 'hard' : 'again';
}
