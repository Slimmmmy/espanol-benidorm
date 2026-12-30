import { getSetting } from './db.js';
import { extractJson, dropUnfinished, recentMessages } from './util.js';
import { WORD_ENRICH_SYSTEM, DIALOGUE_SYSTEM, GRAMMAR_SYSTEM, SPEECH_COACH_SYSTEM, DAILY_WORDS_SYSTEM, LESSON_GEN_SYSTEM, LESSON_REVIEW_SYSTEM, COURSE_GEN_SYSTEM, CHAT_TUTOR_SYSTEM, ASSIGNMENT_GEN_SYSTEM, ASSIGNMENT_CHECK_SYSTEM, MEMORY_EXTRACT_SYSTEM, VOICE_COACH_HINT, ROLEPLAY_SYSTEM, ROLEPLAY_DEBRIEF_SYSTEM, READER_SYSTEM, READER_QA_SYSTEM, CAPTURE_SYSTEM, LESSON_VERIFY_SYSTEM, TEXTBOOK_THEORY_SYSTEM, TEXTBOOK_EXERCISES_SYSTEM, TEXTBOOK_ASK_SYSTEM, CONVO_REVIEW_SYSTEM, VOICE_LESSON_SYSTEM } from './prompts.js';
import * as S from './schemas.js';
import { isChoppy } from './tts.js';
import { topicsForLevel } from './curriculum.js';
import { STORY_SYSTEM } from './prompts.js';

export const DEFAULT_MODEL = 'claude-haiku-4-5';
export const DEFAULT_CHAT_MODEL = 'claude-sonnet-5-5';
export const MODELS = [
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 — быстрая и дешёвая' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — умнее, живее в разговоре' },
];
// Устаревшие id из прошлых версий приложения → актуальная замена.
const LEGACY_MODELS = { 'claude-sonnet-4-6': 'claude-sonnet-5-5' };
export const resolveModel = (id, fallback) => LEGACY_MODELS[id] || id || fallback;

const API_URL = 'https://api.anthropic.com/v1/messages';
// Потолок для автоповтора, когда ответ оборвался по лимиту токенов.
export const MAX_OUTPUT_TOKENS = 8000;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

// Тело запроса к Messages API. Чистая функция.
// Sonnet 5.5 по умолчанию «думает» — для коротких учебных ответов выключаем размышления
// (between_tools без инструментов = без размышлений) и ставим низкое усилие: быстрее и дешевле.
// cache: автоматический кэш промпта — выгоден в многоходовых разговорах (чат, сценки).
// schema: JSON-схема ответа (structured outputs) — модель гарантированно вернёт JSON этой формы.
export function buildRequest({ model, system, messages, maxTokens, cache = false, minimal = false, schema = null }) {
  const body = { model, max_tokens: maxTokens, system, messages };
  const headers = {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  if (cache) body.cache_control = { type: 'ephemeral' };
  if (!minimal && model.startsWith('claude-sonnet-5-5')) {
    body.thinking = { type: 'between_tools' };
    body.output_config = { effort: 'low' };
    body.fallbacks = 'default';
    headers['anthropic-beta'] = FALLBACK_BETA;
  }
  if (!minimal && schema) body.output_config = { ...(body.output_config || {}), format: { type: 'json_schema', schema } };
  return { headers, body };
}

async function post(apiKey, req) {
  try {
    return await fetch(API_URL, {
      method: 'POST',
      headers: { ...req.headers, 'x-api-key': apiKey },
      body: JSON.stringify(req.body),
    });
  } catch (e) {
    throw new Error('Нет сети. AI-функции недоступны офлайн.');
  }
}

// tier: 'fast' — короткие задачи (словарь, проверки); 'chat' — разговор, сценки, уроки.
export async function callClaude({ system, messages, model, maxTokens = 1024, tier = 'fast', cache = false, schema = null, retryOnTruncate = true }) {
  const apiKey = await getSetting('apiKey');
  if (!apiKey) {
    throw new Error('Не задан API-ключ. Откройте Настройки и вставьте ключ.');
  }
  const fast = resolveModel(await getSetting('model'), DEFAULT_MODEL);
  const chosenModel = model || (tier === 'chat' ? resolveModel(await getSetting('chatModel'), DEFAULT_CHAT_MODEL) : fast);

  let req = buildRequest({ model: chosenModel, system, messages, maxTokens, cache, schema });
  let res = await post(apiKey, req);
  // Если дополнительные параметры (бета, схема) не приняты — повторяем простым запросом;
  // промпт всё равно просит JSON, а extractJson его разберёт.
  if (res.status === 400 && (req.body.thinking || req.body.output_config)) {
    req = buildRequest({ model: chosenModel, system, messages, maxTokens, cache, minimal: true });
    res = await post(apiKey, req);
  }

  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).error?.message || ''; } catch {}
    if (res.status === 401) throw new Error('Неверный API-ключ. Проверьте Настройки.');
    if (res.status === 429) throw new Error('Превышен лимит запросов. Попробуйте позже.');
    if (res.status === 404) throw new Error(`Модель ${chosenModel} недоступна для вашего ключа. Выберите другую в Настройках.`);
    throw new Error(`Ошибка API (${res.status}). ${detail}`);
  }

  const data = await res.json();
  if (data.stop_reason === 'refusal') throw new Error('Модель отказалась отвечать на этот запрос. Переформулируйте, пожалуйста.');
  // Ответ упёрся в лимит токенов и оборван. Один раз повторяем сразу с максимальным запасом
  // (платим только за написанное, а второго повтора не будет).
  if (data.stop_reason === 'max_tokens' && retryOnTruncate && maxTokens < MAX_OUTPUT_TOKENS) {
    return callClaude({
      system, messages, model: chosenModel, tier, cache, schema,
      maxTokens: MAX_OUTPUT_TOKENS,
      retryOnTruncate: false,
    });
  }
  const block = (data.content || []).find((b) => b.type === 'text');
  const text = block ? block.text : '';
  // Обычный текст (чат, вопросы по странице) оборван и после повтора — говорим об этом прямо в ответе.
  if (data.stop_reason === 'max_tokens' && !schema && text) return `${text}…\n\n${CUT_TEXT_NOTE}`;
  return text;
}

export const CUT_TEXT_NOTE = '⚠️ Ответ не поместился целиком. Попросите продолжить.';
const CUT_ERROR = 'Ответ модели оборвался и пришёл не целиком. Попробуйте ещё раз.';

// Разбор JSON-ответа. Оборванный ответ по умолчанию — ошибка: иначе ученик получил бы упражнения без ключа,
// незачтённые верные ответы или обрезанную память. Где начало полезно и само по себе (теория, страница книги,
// переписка), передаём partialSchema: недописанный последний элемент убирается, а у результата остаётся
// incomplete: true — экран обязан об этом сказать.
export function parseReply(text, partialSchema = null) {
  const out = extractJson(text);
  if (!out.incomplete) return out;
  if (!partialSchema) throw new Error(CUT_ERROR);
  return dropUnfinished(out, partialSchema);
}

// Неполный ответ, в котором нет главного (ни одного раздела, абзаца, сообщения), показывать незачем.
function requireSome(out, key) {
  if (out.incomplete && !(out[key] || []).length) throw new Error(CUT_ERROR);
  return out;
}

export async function testConnection() {
  try {
    const text = await callClaude({
      messages: [{ role: 'user', content: 'Responde solo con la palabra: OK' }],
      maxTokens: 16,
    });
    return { ok: true, message: `Связь есть. Ответ: ${text.trim()}` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

export async function enrichWord(input) {
  const text = await callClaude({
    system: WORD_ENRICH_SYSTEM,
    schema: S.WORD_ENRICH,
    messages: [{ role: 'user', content: input }],
    maxTokens: 400,
  });
  return parseReply(text);
}

export async function generateDialogue(topic, level = 'A2-B1') {
  const text = await callClaude({
    system: DIALOGUE_SYSTEM,
    schema: S.DIALOGUE,
    messages: [{ role: 'user', content: `Тема: ${topic}. Уровень: ${level}.` }],
    maxTokens: 900,
  });
  return parseReply(text);
}

export async function checkGrammar(text) {
  const out = await callClaude({
    system: GRAMMAR_SYSTEM,
    schema: S.GRAMMAR,
    messages: [{ role: 'user', content: text }],
    maxTokens: 500,
  });
  return parseReply(out);
}

export async function gradeSpeech(target, heard) {
  const text = await callClaude({
    system: SPEECH_COACH_SYSTEM,
    schema: S.SPEECH_COACH,
    messages: [{ role: 'user', content: `Эталон: ${target}\nРаспозналось: ${heard}` }],
    maxTokens: 500,
  });
  return parseReply(text);
}

export async function generateDailyWords(knownEs = [], candidates = []) {
  const known = knownEs.slice(0, 200).join(', ');
  const text = await callClaude({
    system: DAILY_WORDS_SYSTEM,
    schema: S.DAILY_WORDS,
    messages: [{ role: 'user', content: `Слова, которые ученик уже знает (не повторяй их): ${known || '(пока пусто)'}${candidates.length ? `\nЧастотные кандидаты (самые частые слова испанского, которых ещё нет в словаре): ${candidates.join(', ')}` : ''}` }],
    maxTokens: 800,
  });
  return parseReply(text);
}

export async function generateLesson(profile, topic) {
  const text = await callClaude({
    system: LESSON_GEN_SYSTEM,
    schema: S.LESSON_GEN,
    tier: 'chat',
    messages: [{ role: 'user', content: `Профиль ученика: ${JSON.stringify(profile)}\nТема урока: ${topic}` }],
    maxTokens: 1200,
  });
  const lesson = normalizeLesson(parseReply(text));
  try {
    return applyLessonCheck(lesson, await verifyLesson(lesson));
  } catch (e) {
    return lesson; // проверка — подстраховка: если не удалась, показываем урок как есть
  }
}

// Приводит упражнения к единому виду: у «choice» — варианты и индекс, у «open» — эталон.
export function normalizeLesson(lesson) {
  const exercises = ((lesson && lesson.exercises) || []).map((ex) => {
    const options = Array.isArray(ex.options) ? ex.options : [];
    const type = ex.type === 'choice' && options.length >= 2 ? 'choice' : 'open';
    const out = { type, prompt: ex.prompt || '' };
    for (const k of ['stage', 'why', 'topic']) if (ex[k]) out[k] = ex[k]; // поля упражнений учебника
    if (type === 'choice') {
      out.options = options;
      out.answer = Number.isInteger(ex.answer) && ex.answer >= 0 && ex.answer < options.length ? ex.answer : 0;
    } else {
      out.expected = ex.expected || (options[ex.answer] ?? '');
    }
    return out;
  }).filter((ex) => ex.prompt);
  return { ...lesson, exercises };
}

// Независимая проверка ключей: вторая модель решает упражнения сама и сверяет с эталоном.
export async function verifyLesson(lesson) {
  const items = lesson.exercises.map((ex, i) => ({
    n: i + 1, type: ex.type, prompt: ex.prompt,
    ...(ex.type === 'choice' ? { options: ex.options, answer: ex.answer } : { expected: ex.expected }),
  }));
  const text = await callClaude({
    system: LESSON_VERIFY_SYSTEM,
    schema: S.LESSON_VERIFY,
    tier: 'chat',
    messages: [{ role: 'user', content: `Тема: ${lesson.topic}\nУпражнения: ${JSON.stringify(items)}` }],
    maxTokens: 900,
  });
  return parseReply(text, S.LESSON_VERIFY); // проверенное начало списка полезно: остальные ключи остаются как были
}

// Применяет исправления проверки. Чистая функция.
export function applyLessonCheck(lesson, check) {
  const res = (check && check.exercises) || [];
  const exercises = lesson.exercises.map((ex, i) => {
    const r = res[i];
    if (!r || r.ok) return ex;
    if (ex.type === 'choice' && Number.isInteger(r.answer) && r.answer >= 0 && r.answer < ex.options.length) {
      return { ...ex, answer: r.answer, fixed: true };
    }
    if (ex.type === 'open' && r.expected && r.expected.trim()) return { ...ex, expected: r.expected.trim(), fixed: true };
    return ex;
  });
  return { ...lesson, exercises };
}

export async function reviewLesson(lesson, answers) {
  const items = (lesson.exercises || []).map((ex, i) => ({
    prompt: ex.prompt,
    expected: ex.type === 'choice' ? (ex.options || [])[ex.answer] : ex.expected,
    answer: answers[i] || '',
  }));
  const text = await callClaude({
    system: LESSON_REVIEW_SYSTEM,
    schema: S.LESSON_REVIEW,
    tier: 'chat',
    messages: [{ role: 'user', content: `Тема: ${lesson.topic}\nУпражнения и ответы ученика: ${JSON.stringify(items)}` }],
    maxTokens: 2500,
  });
  return gradeLesson(lesson, answers, parseReply(text));
}

// Выбор варианта сверяем с ключом сами: модель здесь только объясняет и не может ошибиться в счёте.
// Чистая функция.
export function gradeLesson(lesson, answers, review) {
  const exercises = lesson.exercises || [];
  const results = (review && review.results) || [];
  if (results.length < exercises.length) throw new Error(CUT_ERROR);
  return {
    ...review,
    results: exercises.map((ex, i) => {
      if (!answers[i]) return { ...results[i], correct: false, corrected: '' };
      if (ex.type !== 'choice') return results[i];
      return { ...results[i], correct: answers[i] === (ex.options || [])[ex.answer], corrected: '' };
    }),
  };
}

// Учебник: теория урока по проверенному плану (кэшируется на устройстве — второй раз бесплатно).
export async function generateTheory(brief, profile) {
  const text = await callClaude({
    system: TEXTBOOK_THEORY_SYSTEM,
    schema: S.TEXTBOOK_THEORY,
    tier: 'chat',
    messages: [{ role: 'user', content: `Профиль ученика: ${JSON.stringify(profile)}\n\n${brief}` }],
    maxTokens: 6000,
  });
  return requireSome(parseReply(text, S.TEXTBOOK_THEORY), 'sections');
}

// Учебник: упражнения (каждый раз новые) + независимая проверка ключей вторым преподавателем.
export async function generateTextbookExercises(step, brief, theory, profile) {
  const recap = theory && Array.isArray(theory.summary) ? `\nШпаргалка теории:\n- ${theory.summary.join('\n- ')}` : '';
  const text = await callClaude({
    system: TEXTBOOK_EXERCISES_SYSTEM,
    schema: S.TEXTBOOK_EXERCISES,
    tier: 'chat',
    messages: [{ role: 'user', content: `Профиль ученика: ${JSON.stringify(profile)}\n\n${brief}${recap}` }],
    maxTokens: 4000,
  });
  const lesson = normalizeLesson({ topic: step.topic, title: step.title, ...parseReply(text) });
  try {
    return applyLessonCheck(lesson, await verifyLesson(lesson));
  } catch (e) {
    return lesson;
  }
}

// Учебник: вопрос ученика по уроку («почему?», «объясни проще»).
export async function askAboutLesson(brief, question, history = []) {
  const prev = history.slice(-3).map((h) => `Вопрос: ${h.q}\nОтвет: ${h.a}`).join('\n\n');
  const text = await callClaude({
    system: TEXTBOOK_ASK_SYSTEM,
    schema: S.TEXTBOOK_ASK,
    tier: 'chat',
    messages: [{ role: 'user', content: `${brief}${prev ? `\n\nРанее в этом уроке:\n${prev}` : ''}\n\nВопрос ученика: ${question}` }],
    maxTokens: 1200,
  });
  return parseReply(text);
}

// Урок голосом: следующая реплика учителя. Начало запроса не меняется весь урок — работает кэш промпта.
export const VOICE_LESSON_START = '(Начни урок: одной фразой скажи, о чём он, и сразу переходи к первому пункту.)';
const ONE_LANG_NOTE = 'Важно: распознавание сейчас понимает только один язык, указанный в "listen". Русские слова в испанском ответе придут искажёнными: на бессмыслицу переспроси. Раз в пункт спрашивай по-русски, всё ли понятно, и ставь "listen": "ru".';
const REWRITE_NOTE = '(Служебное, не ученик. В этой реплике языки смешаны внутри куска или русский кусок — обрывок. Верни тот же ответ, но перепиши "say": в каждом куске один язык и законченная фраза, в русских кусках ни одного испанского слова.)';
export async function voiceLessonTurn(brief, profile, history, { oneLang = false, male = false } = {}) {
  const base = recentMessages([{ role: 'user', content: VOICE_LESSON_START }, ...(history || [])], 80, 20);
  const ask = async (messages) => {
    const r = parseReply(await callClaude({
      system: `${VOICE_LESSON_SYSTEM}\nГолос у тебя ${male ? 'мужской: говори о себе в мужском роде' : 'женский: говори о себе в женском роде'}.\n\n${brief}\n\nПрофиль ученика: ${JSON.stringify(profile)}${oneLang ? `\n\n${ONE_LANG_NOTE}` : ''}`,
      schema: S.VOICE_LESSON,
      messages,
      maxTokens: 1000,
      tier: 'chat',
      cache: true,
    }));
    if (!r || !Array.isArray(r.say) || !r.say.some((p) => p && String(p.text || '').trim())) throw new Error(CUT_ERROR);
    return r;
  };
  const r = await ask(base);
  if (!isChoppy(r.say)) return r;
  // Обрывки на слух неразборчивы — просим переписать. Оценку ответа берём из первого раза.
  try {
    const fixed = await ask([...base, { role: 'assistant', content: JSON.stringify(r) }, { role: 'user', content: REWRITE_NOTE }]);
    return { ...r, say: fixed.say };
  } catch (err) { return r; }
}

export async function generateCourse(profile, goal) {
  const text = await callClaude({
    system: COURSE_GEN_SYSTEM,
    schema: S.COURSE_GEN,
    tier: 'chat',
    messages: [{ role: 'user', content: `Профиль ученика: ${JSON.stringify(profile)}\nЦель: ${goal}\nГрамматические темы по уровням (Plan Curricular Института Сервантеса):\n${topicsForLevel(profile && profile.level).map((l) => `${l.level}: ${l.topics.join('; ')}`).join('\n')}` }],
    maxTokens: 1100,
  });
  return parseReply(text);
}

// Профиль передаётся «снимком» на всю беседу, а подсказка про голос — в последнем сообщении,
// чтобы начало запроса не менялось от реплики к реплике и работал кэш промпта.
export async function chatReply(history, profile, opts = {}) {
  const messages = recentMessages(history, 30, 10);
  if (opts && opts.voice && messages.length) {
    const last = messages[messages.length - 1];
    messages[messages.length - 1] = { role: last.role, content: `${last.content}\n\n(${VOICE_COACH_HINT})` };
  }
  const system = `${CHAT_TUTOR_SYSTEM}\nПрофиль ученика: ${JSON.stringify(profile)}`;
  return callClaude({ system, messages, maxTokens: 1500, tier: 'chat', cache: true });
}

export async function generateAssignment(profile, topic) {
  const text = await callClaude({
    system: ASSIGNMENT_GEN_SYSTEM,
    schema: S.ASSIGNMENT_GEN,
    messages: [{ role: 'user', content: `Профиль ученика: ${JSON.stringify(profile)}\nТема (если задана): ${topic || '(на твой выбор по слабым местам)'}` }],
    maxTokens: 400,
  });
  return parseReply(text);
}

export async function checkAssignment(task, answer) {
  const text = await callClaude({
    system: ASSIGNMENT_CHECK_SYSTEM,
    schema: S.ASSIGNMENT_CHECK,
    messages: [{ role: 'user', content: `Задание: ${task}\nОтвет ученика: ${answer}` }],
    maxTokens: 500,
  });
  return parseReply(text);
}

export async function extractMemory(existingNotes, userMsg, assistantMsg, knownTopics = []) {
  const text = await callClaude({
    system: MEMORY_EXTRACT_SYSTEM,
    schema: S.MEMORY_EXTRACT,
    messages: [{ role: 'user', content: `Текущие заметки: ${JSON.stringify(existingNotes || [])}\nИзвестные темы ошибок ученика: ${JSON.stringify(knownTopics)}\nУченик: ${userMsg || ''}\nПреподаватель: ${assistantMsg || ''}` }],
    maxTokens: 1500,
  });
  return parseReply(text);
}

export const ROLEPLAY_START = '(Начни сцену своей первой репликой.)';

function sceneBrief(scene) {
  return `Сцена: ${scene.title}\nТвоя роль: ${scene.role}\nОбстановка: ${scene.setting}\nЦель ученика: ${scene.goal}${(scene.targets || []).length ? `\nЭто вторая попытка той же сцены. По ходу разговора дай ученику естественный повод сказать эти фразы, но сам их не произноси и в "hint" не подставляй: ${scene.targets.join(' | ')}` : ''}`;
}

export async function roleplayReply(scene, history) {
  const messages = recentMessages([{ role: 'user', content: ROLEPLAY_START }, ...(history || [])], 40, 10);
  const text = await callClaude({
    system: `${ROLEPLAY_SYSTEM}\n\n${sceneBrief(scene)}`,
    schema: S.ROLEPLAY,
    messages,
    maxTokens: 500,
    tier: 'chat',
    cache: true,
  });
  return parseReply(text);
}

export async function debriefRoleplay(scene, transcript) {
  const text = await callClaude({
    system: ROLEPLAY_DEBRIEF_SYSTEM,
    schema: S.ROLEPLAY_DEBRIEF,
    messages: [{ role: 'user', content: `${sceneBrief(scene)}\n\nСтенограмма:\n${transcript}` }],
    maxTokens: 1200,
    tier: 'chat',
  });
  return parseReply(text);
}

// Фото страницы книги → текст, перевод, смысл, слова, грамматика.
export function buildReaderMessages(imageB64, knownEs = [], book = '') {
  const known = knownEs.slice(0, 300).join(', ');
  return [{
    role: 'user',
    content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageB64 } },
      { type: 'text', text: `${book ? `Книга: ${book}\n` : ''}Слова, которые ученик уже знает (не включай их в "words"): ${known || '(пока пусто)'}` },
    ],
  }];
}

export async function readBookPage(imageB64, knownEs, book) {
  const text = await callClaude({
    system: READER_SYSTEM,
    schema: S.READER,
    messages: buildReaderMessages(imageB64, knownEs, book),
    maxTokens: 6000,
    tier: 'chat',
  });
  return requireSome(parseReply(text, S.READER), 'paragraphs');
}

export async function askAboutPage(pageText, history) {
  return callClaude({
    system: `${READER_QA_SYSTEM}\n\nТекст страницы:\n${pageText}`,
    messages: recentMessages(history, 20),
    maxTokens: 700,
    tier: 'chat',
    cache: true,
  });
}

// Слово «как услышал» → 1–3 варианта испанского слова.
export async function resolveHeardWord(raw, context = '') {
  const text = await callClaude({
    system: CAPTURE_SYSTEM,
    schema: S.CAPTURE,
    messages: [{ role: 'user', content: `Записал так: ${raw}${context ? `\nГде услышал: ${context}` : ''}` }],
    maxTokens: 700,
  });
  return parseReply(text);
}

// Короткая история из знакомых слов + 2–3 новых (понятное чтение).
export async function generateStory({ level, known = [], fresh = [], topic = '' }) {
  const text = await callClaude({
    system: STORY_SYSTEM,
    schema: S.STORY,
    tier: 'chat',
    messages: [{ role: 'user', content: `Уровень: ${level}\nЗнакомые слова: ${known.slice(0, 300).join(', ') || '(почти нет — пиши очень просто)'}\nНовые слова для истории: ${fresh.join(', ')}${topic ? `\nТема: ${topic}` : ''}` }],
    maxTokens: 2000,
  });
  return parseReply(text);
}

// Скриншоты переписки → разбор сообщений ученика. images — [{ b64, part, parts }] в порядке прикрепления.
// Куски одного длинного скриншота подписываем: их порядок точный, а отдельные скриншоты могли выбрать вразнобой.
export function buildConvoMessages(images, note = '') {
  return [{
    role: 'user',
    content: [
      ...images.flatMap(({ b64, part, parts }, i) => [
        { type: 'text', text: `Картинка ${i + 1} из ${images.length}${parts > 1 ? ` (длинный скриншот, часть ${part} из ${parts})` : ''}:` },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
      ]),
      { type: 'text', text: note ? `Контекст от ученика: ${note}` : 'Разбери переписку.' },
    ],
  }];
}

export async function reviewConversation(images, note = '') {
  const text = await callClaude({
    system: CONVO_REVIEW_SYSTEM,
    schema: S.CONVO_REVIEW,
    messages: buildConvoMessages(images, note),
    maxTokens: 6000,
    tier: 'chat',
  });
  return requireSome(parseReply(text, S.CONVO_REVIEW), 'messages');
}
