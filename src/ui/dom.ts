// 极简 DOM 构建辅助
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      el.className = String(v);
    } else if (k === 'dataset') {
      Object.assign(el.dataset, v);
    } else if (typeof v === 'boolean') {
      if (v) el.setAttribute(k, '');
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function clear(node: Node): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function label(text: string, input: HTMLElement): HTMLLabelElement {
  return h('label', { class: 'field' }, h('span', {}, text), input);
}

export function numberInput(value: number, step: number, onChange: (v: number) => void, min?: number, max?: number): HTMLInputElement {
  const input = h('input', {
    type: 'number',
    step: String(step),
    value: String(value),
  } as Record<string, string | EventListener>);
  if (min !== undefined) input.min = String(min);
  if (max !== undefined) input.max = String(max);
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (Number.isFinite(v)) onChange(v);
  });
  return input;
}

export function textInput(value: string, onChange: (v: string) => void): HTMLInputElement {
  const input = h('input', { type: 'text', value } as Record<string, string | EventListener>);
  input.addEventListener('change', () => onChange(input.value));
  return input;
}

export function selectInput<T extends string>(
  value: T,
  options: Array<[T, string]>,
  onChange: (v: T) => void,
): HTMLSelectElement {
  const sel = h('select');
  for (const [v, name] of options) {
    const opt = h('option', { value: v }, name);
    if (v === value) opt.selected = true;
    sel.append(opt);
  }
  sel.addEventListener('change', () => onChange(sel.value as T));
  return sel;
}

export function toast(msg: string, kind: 'info' | 'error' | 'ok' = 'info'): void {
  const box = document.getElementById('toast-box');
  if (!box) return;
  const t = h('div', { class: `toast toast-${kind}` }, msg);
  box.append(t);
  setTimeout(() => {
    t.classList.add('fade');
    setTimeout(() => t.remove(), 400);
  }, 3200);
}
