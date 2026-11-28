// 玻璃库页:维护玻璃光学参数与防鸟撞图案
import { h, labeled, numInput, select, toast, pct } from '../ui/dom';
import { projectToolbar } from '../ui/toolbar';
import { store } from '../state/store';
import { uid } from '../core/math';
import { coatedReflectanceDeg, normalReflectance } from '../core/fresnel';
import type { GlassType, PatternType } from '../core/types';

const PATTERN_OPTIONS: [PatternType, string][] = [
  ['none', '无图案(普通玻璃)'],
  ['dots', '点阵'],
  ['stripes-vertical', '竖向条纹'],
  ['stripes-horizontal', '横向条纹'],
];

export function glassPage(): HTMLElement {
  const p = store.project!;
  let selectedId = p.glassLibrary[0]?.id ?? '';

  const editor = h('div', { class: 'card' });
  const list = h('div', {});

  function tintCss(g: GlassType): string {
    const c = g.tint.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
    return `rgb(${c.join(',')})`;
  }

  function renderList(): void {
    list.replaceChildren(
      h('div', { class: 'card' },
        h('h3', {}, `玻璃库 (${p.glassLibrary.length})`),
        ...p.glassLibrary.map((g) =>
          h('div', {
            class: `glass-row ${g.id === selectedId ? 'active' : ''}`,
            style: g.id === selectedId ? 'border-color:var(--brand)' : '',
            onclick: () => { selectedId = g.id; renderEditor(); renderList(); },
          },
            h('div', { class: 'swatch', style: `background:${tintCss(g)}` }),
            h('div', {},
              h('div', { style: 'font-weight:600' }, g.name, g.builtin ? h('span', { class: 'tag gray', style: 'margin-left:6px' }, '内置') : ''),
              h('div', { class: 'muted small-text' },
                `R₀ ${pct(g.reflectance)} · T₀ ${pct(g.transmittance)} · IOR ${g.ior} · `,
                g.pattern === 'none' ? '无图案' : `${patternLabel(g.pattern)} 间距 ${g.patternSpacing}mm`),
            ),
            h('div', { class: 'row-actions' },
              !g.builtin ? h('button', {
                class: 'small danger', onclick: (e: Event) => {
                  e.stopPropagation();
                  if (p.panels.some((x) => x.glassId === g.id)) {
                    toast('该玻璃已被面板引用,不能删除', 'error');
                    return;
                  }
                  p.glassLibrary = p.glassLibrary.filter((x) => x.id !== g.id);
                  if (selectedId === g.id) selectedId = p.glassLibrary[0]?.id ?? '';
                  store.emit(); renderList(); renderEditor();
                },
              }, '删除') : h('span', { class: 'tag gray' }, '受保护'),
            ),
          ),
        ),
        h('div', { class: 'divider' }),
        h('button', { class: 'primary', onclick: () => addGlass() }, '+ 新建玻璃类型'),
      ),
    );
  }

  function addGlass(): void {
    const g: GlassType = {
      id: uid('glass'),
      name: `自定义玻璃 ${p.glassLibrary.length + 1}`,
      reflectance: 0.15,
      transmittance: 0.6,
      ior: 1.52,
      tint: [0.8, 0.85, 0.9],
      pattern: 'none',
      patternSpacing: 50,
      patternCoverage: 0.3,
    };
    p.glassLibrary.push(g);
    selectedId = g.id;
    store.emit();
    renderList();
    renderEditor();
  }

  function renderEditor(): void {
    const g = p.glassLibrary.find((x) => x.id === selectedId);
    if (!g) {
      editor.replaceChildren(h('div', { class: 'muted' }, '请选择或新建一种玻璃。'));
      return;
    }
    const commit = (): void => {
      g.reflectance = Math.min(0.95, Math.max(0.01, g.reflectance));
      g.transmittance = Math.min(0.98, Math.max(0, g.transmittance));
      store.emit();
      renderList();
      renderCurve(g);
    };

    const nameInput = h('input', { type: 'text', value: g.name }) as HTMLInputElement;
    nameInput.addEventListener('change', () => { g.name = nameInput.value; store.emit(); renderList(); });
    const tintInput = h('input', {
      type: 'color',
      value: rgbToHex(g.tint),
    }) as HTMLInputElement;
    tintInput.addEventListener('change', () => {
      g.tint = hexToRgb(tintInput.value);
      store.emit(); renderList();
    });

    const curve = h('canvas', { width: 460, height: 200, style: 'width:100%;background:var(--bg);border-radius:8px' }) as HTMLCanvasElement;

    editor.replaceChildren(
      h('h3', {}, '玻璃参数编辑'),
      h('div', { class: 'grid cols-2' },
        labeled('名称', nameInput),
        labeled('镀膜颜色', tintInput),
        labeled('法向反射率 R₀ (0~0.95)', numInput(g.reflectance, 0.01, (v) => { g.reflectance = v; commit(); })),
        labeled('法向透射率 T₀ (0~0.98)', numInput(g.transmittance, 0.01, (v) => { g.transmittance = v; commit(); })),
        labeled('折射率 IOR', numInput(g.ior, 0.01, (v) => { g.ior = v; commit(); })),
        labeled('图案类型', select(PATTERN_OPTIONS.map(([v, t]) => [v, t] as [string, string]), g.pattern, (v) => {
          g.pattern = v as PatternType;
          store.emit(); renderList(); renderEditor();
        })),
      ),
      h('div', { class: 'divider' }),
      g.pattern === 'none'
        ? h('div', { class: 'muted small-text' }, '该玻璃无防鸟撞图案。鸟类友好设计通常要求点阵/条纹间距 ≤ 100mm(2×2 英寸准则)。')
        : h('div', { class: 'grid cols-2' },
            labeled('图案间距 (mm)', numInput(g.patternSpacing, 5, (v) => {
              g.patternSpacing = Math.max(5, v);
              const safe = g.patternSpacing <= p.settings.birdSafeSpacing;
              toast(safe ? '间距满足鸟类友好阈值' : '间距超过鸟类友好阈值,驱鸟效果不足', safe ? 'ok' : 'error');
              commit();
            })),
            labeled('图案覆盖率 (0~1)', numInput(g.patternCoverage, 0.05, (v) => { g.patternCoverage = v; commit(); })),
          ),
      h('div', { class: 'divider' }),
      h('h3', {}, '随入射角变化的反射率(精确菲涅尔)'),
      curve,
      h('div', { class: 'muted small-text' },
        `无镀膜介质理论法向反射率 R₀(IOR=${g.ior}) = ${(normalReflectance(g.ior) * 100).toFixed(2)}%;`,
        ' 掠射角(89°)反射率趋近 100%。曲线由与 GPU compute 相同的镀膜菲涅尔公式计算。'),
    );
    renderCurve(g, curve);
  }

  function renderCurve(g: GlassType, canvas?: HTMLCanvasElement): void {
    const cv = canvas ?? editor.querySelector('canvas');
    if (!cv) return;
    const ctx = cv.getContext('2d')!;
    const W = cv.width, H = cv.height, padL = 44, padB = 30, padT = 14, padR = 12;
    ctx.clearRect(0, 0, W, H);
    // 轴
    ctx.strokeStyle = '#889'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL, H - padB); ctx.lineTo(W - padR, H - padB); ctx.stroke();
    ctx.fillStyle = '#788'; ctx.font = '11px sans-serif';
    for (let i = 0; i <= 5; i++) {
      const y = padT + ((H - padT - padB) * i) / 5;
      const val = 1 - i / 5;
      ctx.fillText(`${(val * 100).toFixed(0)}%`, 6, y + 4);
      ctx.strokeStyle = '#dde3ec';
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    }
    for (let i = 0; i <= 6; i++) {
      const x = padL + ((W - padL - padR) * i) / 6;
      ctx.fillText(`${i * 15}°`, x - 8, H - padB + 16);
    }
    const px = (deg: number) => padL + (deg / 90) * (W - padL - padR);
    const py = (r: number) => padT + (1 - r) * (H - padT - padB);
    // 镀膜反射率曲线
    ctx.strokeStyle = '#1f6fb2'; ctx.lineWidth = 2.5; ctx.beginPath();
    for (let d = 0; d <= 90; d += 1) {
      const r = coatedReflectanceDeg(d, g.ior, g.reflectance);
      const x = px(d), y = py(r);
      if (d === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // 裸介质菲涅尔参考
    ctx.strokeStyle = '#e6a726'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5; ctx.beginPath();
    for (let d = 0; d <= 90; d += 1) {
      const r = coatedReflectanceDeg(d, g.ior, normalReflectance(g.ior));
      const x = px(d), y = py(r);
      if (d === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke(); ctx.setLineDash([]);
    // 图例
    ctx.fillStyle = '#1f6fb2'; ctx.fillRect(padL + 8, padT + 4, 16, 3);
    ctx.fillStyle = '#5a6675'; ctx.fillText('镀膜玻璃 R(θ)', padL + 28, padT + 9);
    ctx.fillStyle = '#e6a726'; ctx.fillRect(padL + 150, padT + 4, 16, 3);
    ctx.fillStyle = '#5a6675'; ctx.fillText('裸介质菲涅尔参考', padL + 170, padT + 9);
  }

  renderList();
  renderEditor();

  return h('div', {},
    projectToolbar(),
    h('div', { class: 'page-head' },
      h('h2', {}, '玻璃库'),
      h('span', { class: 'sub' }, '录入反射率、透射率、折射率、镀膜颜色与防鸟撞点阵/条纹图案')),
    h('div', { class: 'grid cols-2' }, list, editor),
  );
}

function patternLabel(p: PatternType): string {
  return PATTERN_OPTIONS.find(([v]) => v === p)?.[1] ?? p;
}
function rgbToHex(rgb: number[]): string {
  const c = rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}
function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
