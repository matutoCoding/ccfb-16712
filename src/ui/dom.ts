// 极简 DOM 构建辅助
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener | undefined> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      el.className = String(v);
    } else if (k === 'value') {
      (el as HTMLInputElement).value = String(v);
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

export function mount(parent: HTMLElement, ...nodes: Node[]): void {
  parent.replaceChildren(...nodes);
}

export function labeled(label: string, input: HTMLElement): HTMLElement {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

export function numInput(value: number, step: number, onChange: (v: number) => void): HTMLInputElement {
  const input = h('input', { type: 'number', step: String(step), value }) as HTMLInputElement;
  input.addEventListener('change', () => onChange(Number(input.value)));
  return input;
}

export function textInput(value: string, onChange: (v: string) => void): HTMLInputElement {
  const input = h('input', { type: 'text', value }) as HTMLInputElement;
  input.addEventListener('change', () => onChange(input.value));
  return input;
}

export function select(options: [string, string][], value: string, onChange: (v: string) => void): HTMLSelectElement {
  const sel = h('select', {}) as HTMLSelectElement;
  for (const [v, t] of options) sel.append(h('option', { value: v, selected: v === value }, t));
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

export function toast(msg: string, kind: 'info' | 'error' | 'ok' = 'info'): void {
  const box = document.getElementById('toast')!;
  const item = h('div', { class: `toast toast-${kind}` }, msg);
  box.append(item);
  setTimeout(() => {
    item.style.opacity = '0';
    setTimeout(() => item.remove(), 400);
  }, 2600);
}

export function pct(x: number, digits = 1): string {
  return `${(x * 100).toFixed(digits)}%`;
}

export function f1(x: number): string {
  return x.toFixed(1);
}
