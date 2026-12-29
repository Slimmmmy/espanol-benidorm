// Скороговорки (trabalenguas): тексты, советы русскоязычному и прогресс. Без побочных эффектов.
// Это настоящие народные скороговорки; у многих есть варианты. Текст взят дословно со страницы src.
// Чтобы добавить новую: parts, соединённые пробелом, должны давать весь текст (проверяет тест).

const GI = 'https://www.guiainfantil.com/articulos/ocio/trabalenguas/trabalenguas-faciles-para-ninos/';
const OMNI = 'https://www.omniglot.com/language/tonguetwisters/spanish.htm';
const PYM = 'https://psicologiaymente.com/cultura/trabalenguas-para-ninos';

export const LEVELS = { 1: 'Разминка', 2: 'Средние', 3: 'Сложные' };
export const REPEATS = 3; // сколько раз подряд говорим на скорость
export const CLEAN_GOAL = 3; // столько чистых подходов — «освоено»

export const TWISTERS = [
  {
    id: 'tito', level: 1, sound: 't перед i, e', src: GI,
    parts: ['Tito toma té,', 'Tita toma tila.'],
    ru: 'Тито пьёт чай, Тита пьёт липовый отвар.',
    tip: 't всегда твёрдое, даже перед i и e: не смягчайте, как в русском «тир». Кончик языка касается верхних зубов.',
  },
  {
    id: 'coco', level: 1, sound: 'чистое o', src: PYM,
    parts: ['Como poco coco como,', 'poco coco compro.'],
    ru: 'Раз я ем мало кокоса, то мало кокоса и покупаю.',
    tip: 'Каждое o звучит полностью, даже без ударения: «ко-мо», а не «кома». Губы круглые.',
  },
  {
    id: 'tubo', level: 1, sound: 'b и v', src: GI,
    parts: ['Juan tuvo un tubo,', 'y el tubo que tuvo', 'se le rompió.'],
    ru: 'У Хуана была труба, и труба, которая у него была, сломалась.',
    tip: 'tuvo и tubo звучат одинаково: b и v между гласными — один мягкий звук, губы почти не смыкаются. Русского «в» здесь нет.',
  },
  {
    id: 'pablito', level: 1, sound: 'l и ударение', src: PYM,
    parts: ['Pablito clavó un clavito.', '¿Qué clavito', 'clavó Pablito?'],
    ru: 'Паблито забил гвоздик. Какой гвоздик забил Паблито?',
    tip: 'Испанское l — среднее между «л» и «ль». Держите ударение: cla-VÓ, но cla-VI-to.',
  },
  {
    id: 'juncos', level: 1, sound: 'j', src: PYM,
    parts: ['Juan junta juncos', 'junto a la zanja.'],
    ru: 'Хуан собирает камыш у канавы.',
    tip: 'j — глубокое «х», глубже русского. В zanja сначала межзубный z, потом j.',
  },
  {
    id: 'bano', level: 1, sound: 'ñ', src: GI,
    parts: ['Cada vez que me baño', 'me hago daño,', 'por eso me baño', 'una vez al año.'],
    ru: 'Каждый раз, когда моюсь, я ушибаюсь, поэтому моюсь раз в год.',
    tip: 'ñ — одно слитное «нь»: ba-ño, а не «бан-йо». h в hago не читается.',
  },
  {
    id: 'tigres', level: 2, sound: 'tr', src: PYM,
    parts: ['Tres tristes tigres', 'tragaban trigo', 'en un trigal.'],
    ru: 'Три грустных тигра ели пшеницу на пшеничном поле.',
    tip: 'После t — один короткий удар r, без лишней гласной. t и r твёрдые и перед e, i: «трэс», а не «трьес».',
  },
  {
    id: 'erre', level: 2, sound: 'rr', src: GI,
    parts: ['Erre con erre guitarra,', 'erre con erre barril,', 'qué rápido ruedan las ruedas', 'del ferrocarril.'],
    ru: 'Эрре и эрре — гитара, эрре и эрре — бочка, как быстро крутятся колёса поезда.',
    tip: 'rr и r в начале слова (rápido, ruedas) — раскат, 2–3 удара. Русское «р» с раскатом подходит, только не смягчайте его перед e, i.',
  },
  {
    id: 'roque', level: 2, sound: 'r и rr рядом', src: 'https://cvc.cervantes.es/lengua/biblioteca_fraseologica/n1_cantera/diversidad_04.htm',
    parts: ['El perro de San Roque', 'no tiene rabo', 'porque Ramón Rodríguez', 'se lo ha robado.'],
    ru: 'У собаки святого Роке нет хвоста, потому что его украл Рамон Родригес.',
    tip: 'Раскат в perro, Roque, rabo, Ramón, robado, а в porque — короткий удар. Не делайте их одинаковыми.',
  },
  {
    id: 'cerezas', level: 2, sound: 'c и z', src: 'https://www.lifeder.com/trabalenguas-cortos/',
    parts: ['Cerezas comí,', 'cerezas cené.', 'Tantas cerezas comí', 'que me encerecé.'],
    ru: 'Вишню ел на обед, вишню ел на ужин. Столько вишни съел, что сам «овишнился».',
    tip: 'Так говорят в Испании: в cerezas два межзубных звука, как английское th. Кончик языка между зубами; r между ними — один лёгкий удар.',
  },
  {
    id: 'sanson', level: 2, sound: 's и z', src: GI,
    parts: ['Si Sansón no sazona', 'su salsa con sal,', 'le sale sosa;', 'le sale sosa su salsa a Sansón', 'si la sazona sin sal.'],
    ru: 'Если Самсон не приправит соус солью, соус выйдет пресным; пресным выйдет соус у Самсона, если приправить его без соли.',
    tip: 's всегда глухое: sosa — не «соза». В sazona сначала s, потом межзубный z.',
  },
  {
    id: 'lado', level: 2, sound: 'мягкое d и гласные', src: GI,
    parts: ['Lado, ledo, lido, lodo, ludo,', 'decirlo al revés lo dudo.', 'Ludo, lodo, lido, ledo, lado.', '¡Qué trabajo me ha costado!'],
    ru: 'Ладо, ледо, лидо, лодо, лудо, наоборот вряд ли скажу. Лудо, лодо, лидо, ледо, ладо. Чего мне это стоило!',
    tip: 'd между гласными — мягкое, почти как th в английском this. Пять гласных чёткие, конечное o не превращается в «а».',
  },
  {
    id: 'quieras', level: 2, sound: 'слитность фразы', src: GI,
    parts: ['¿Cómo quieres que te quiera', 'si el que quiero que me quiera', 'no me quiere', 'como quiero que me quiera?'],
    ru: 'Как ты хочешь, чтобы я тебя любил, если тот, чьей любви я хочу, не любит меня так, как я хочу?',
    tip: 'Говорите кусок на одном дыхании, без пауз между словами. qu — просто «к», r — один лёгкий удар.',
  },
  {
    id: 'cuentos', level: 3, sound: 'ue и ua', src: GI,
    parts: ['Cuando cuentes cuentos,', 'cuenta cuántos cuentos cuentas,', 'porque si no cuentas', 'cuántos cuentos cuentas,', 'nunca sabrás', 'cuántos cuentos has contado.'],
    ru: 'Когда рассказываешь сказки, считай, сколько сказок рассказываешь, ведь если не считать, никогда не узнаешь, сколько рассказал.',
    tip: 'ue и ua — один слог: u короткое и круглое, сразу переходит в e или a. Не «ку-эн», а «куэн».',
  },
  {
    id: 'cipreses', level: 3, sound: 's, c и rr', src: 'https://www.guiainfantil.com/articulos/ocio/trabalenguas/trabalenguas-para-ninos-con-la-letra-s/',
    parts: ['Si cien sierras', 'sierran cien cipreses', 'seiscientas sierras', 'sierran seiscientos cipreses.'],
    ru: 'Если сто пил пилят сто кипарисов, шестьсот пил пилят шестьсот кипарисов.',
    tip: 'Язык всё время переключается: s за зубами, c межзубное, rr с раскатом. В seiscientos s и c идут подряд.',
  },
  {
    id: 'dicho', level: 3, sound: 'ch и d', src: OMNI,
    parts: ['Me han dicho un dicho', 'que han dicho que he dicho yo.', 'Ese dicho está mal dicho;', 'si lo hubiera dicho yo,', 'estaría mejor dicho', 'que el dicho que han dicho', 'que he dicho yo.'],
    ru: 'Мне сказали поговорку, которую, говорят, сказал я. Она сказана плохо; если бы её сказал я, она была бы сказана лучше.',
    tip: 'di — твёрдое, не «дьи». ch — как русское «ч». Гласные соседних слов сливаются: que he — почти один слог.',
  },
  {
    id: 'cielo', level: 3, sound: 'll и dr', src: OMNI,
    parts: ['El cielo está enladrillado.', '¿Quién lo desenladrillará?', 'El desenladrillador', 'que lo desenladrille,', '¡buen desenladrillador será!'],
    ru: 'Небо вымощено кирпичом. Кто его размостит? Кто размостит, тот будет хорошим «размостильщиком».',
    tip: 'Делите длинное слово: des-en-la-dri-lla-DOR. ll — мягкое «й», ближе к нему, чем к «ль».',
  },
];

export const twisterText = (t) => t.parts.join(' ');

// Сборка с конца: последний кусок, затем два последних… до целой фразы. Так конец фразы не «проваливается».
export function buildup(t) {
  return t.parts.map((_, i) => t.parts.slice(t.parts.length - 1 - i).join(' '));
}

// Результат подхода. Лучшее время считаем только по чистым подходам, чтобы не гнаться за скоростью в ущерб звукам.
export function applyRun(progress, id, { clean, ms }, now = Date.now()) {
  const prev = (progress || {})[id] || { tries: 0, clean: 0, best: 0 };
  const next = { tries: prev.tries + 1, clean: prev.clean + (clean ? 1 : 0), best: prev.best, at: now };
  if (clean && ms > 0) next.best = prev.best ? Math.min(prev.best, ms) : ms;
  return { ...(progress || {}), [id]: next };
}

export const isMastered = (p) => !!p && (p.clean || 0) >= CLEAN_GOAL;

// Что предложить: первую неосвоенную по порядку (от простых к сложным); если освоены все — самую давнюю.
export function nextTwister(progress, exceptId = '') {
  const p = progress || {};
  const list = TWISTERS.filter((t) => t.id !== exceptId);
  const start = TWISTERS.findIndex((t) => t.id === exceptId) + 1;
  const ordered = [...TWISTERS.slice(start), ...TWISTERS.slice(0, start)].filter((t) => t.id !== exceptId);
  return ordered.find((t) => !isMastered(p[t.id]))
    || list.slice().sort((a, b) => ((p[a.id] || {}).at || 0) - ((p[b.id] || {}).at || 0))[0];
}

// Слияние двух устройств: счётчики — максимум, время — лучшее.
export function mergeTwisters(a, b) {
  const out = { ...(b || {}) };
  for (const [id, x] of Object.entries(a || {})) {
    const y = out[id];
    if (!y) { out[id] = x; continue; }
    const best = [x.best, y.best].filter((v) => v > 0);
    out[id] = {
      tries: Math.max(x.tries || 0, y.tries || 0),
      clean: Math.max(x.clean || 0, y.clean || 0),
      best: best.length ? Math.min(...best) : 0,
      at: Math.max(x.at || 0, y.at || 0),
    };
  }
  return out;
}

export const fmtSec = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} с`;
