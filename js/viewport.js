// Поведение на iPhone: экранная клавиатура и растущие поля ввода.
// iOS не уменьшает страницу под клавиатуру — она просто накрывает низ, и всё закреплённое внизу оказывается под ней.
// Поэтому считаем высоту клавиатуры сами (visualViewport) и отдаём её в CSS: body.kb-open и --kb.

const MIN_KEYBOARD = 120; // меньше — это панель браузера, а не клавиатура

// Сколько пикселей снизу закрыто клавиатурой. Чистая функция.
export function keyboardInset({ layoutHeight, viewHeight, offsetTop = 0, scale = 1, editing }) {
  if (!editing || scale > 1.01) return 0;
  if (layoutHeight - viewHeight < MIN_KEYBOARD) return 0;
  return Math.max(0, Math.round(layoutHeight - viewHeight - Math.max(0, offsetTop)));
}

const NOT_TEXT = new Set(['checkbox', 'radio', 'file', 'button', 'submit', 'range', 'color', 'time', 'date']);
export function isTextField(el) {
  if (!el || el.disabled) return false;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !NOT_TEXT.has(el.type);
}

function fitBars() {
  document.querySelectorAll('.chat-bar textarea').forEach((t) => {
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + 2}px`;
  });
}

export function initViewport() {
  const vv = window.visualViewport;
  const body = document.body;
  if (vv) {
    let wasOpen = false;
    const update = () => {
      const editing = isTextField(document.activeElement);
      const open = editing && vv.scale <= 1.01 && window.innerHeight - vv.height >= MIN_KEYBOARD;
      const kb = keyboardInset({ layoutHeight: window.innerHeight, viewHeight: vv.height, offsetTop: vv.offsetTop, scale: vv.scale, editing });
      body.classList.toggle('kb-open', open);
      body.style.setProperty('--kb', `${kb}px`);
      body.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      // Клавиатура открылась в разговоре — последние реплики должны остаться на виду.
      if (open && !wasOpen && document.activeElement.closest('.chat-bar')) {
        requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight));
      }
      wasOpen = open;
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    document.addEventListener('focusin', update);
    // Сразу после ухода из поля activeElement ещё не сменился.
    document.addEventListener('focusout', () => setTimeout(update, 0));
  }
  // Поле разговора растёт вместе с текстом; где браузер умеет сам (field-sizing), не вмешиваемся.
  if (!(window.CSS && CSS.supports && CSS.supports('field-sizing', 'content'))) {
    ['input', 'keyup', 'click'].forEach((ev) => document.addEventListener(ev, () => requestAnimationFrame(fitBars)));
  }
}
