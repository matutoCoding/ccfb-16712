// 玻璃库页: 材料 CRUD, 反射率/透射率/镀膜/防鸟图案
import { h, clear, toast, label, numberInput, textInput, selectInput } from '../ui/dom';
import { store } from '../core/store';
import { iorFromR0 } from '../core/fresnel';
import { uid } from '../core/math';
import type { GlassMaterial, PatternType } from '../types';

export class GlassLibraryPage {
  el: HTMLElement;
  private editingId: string | null = null;

  constructor() {
    this.el = h('div', {});
    this.render();
  }

  private render(): void {
    clear(this.el);
    const p = store.project!;
    this.el.append(
      h('div', { class: 'toolbar' },
        h('h2', { style: 'margin:0;margin-right:auto' }, `玻璃库 (${p.materials.length})`),
        h('button', { class: 'btn', onClick: () => this.addMaterial() }, '+ 新增玻璃'),
      ),
      h('div', { class: 'grid-2' }, ...p.materials.map((m) => this.materialCard(m))),
    );
  }

  private materialCard(m: GlassMaterial): HTMLElement {
    const usedCount = store.project!.panels.filter((x) => x.materialId === m.id || x.overrideMaterialId === m.id).length;
    const swatch = h('span', {
      style: `display:inline-block;width:16px;height:16px;border-radius:4px;background:${m.coatingColor};border:1px solid var(--line);vertical-align:middle;margin-right:8px`,
    });
    return h('div', { class: 'card' },
      h('div', { style: 'display:flex;align-items:center;gap:8px' },
        swatch,
        h('strong', { style: 'font-size:15px' }, m.name),
        h('span', { class: 'spacer' }),
        m.birdSafe ? h('span', { class: 'badge low' }, '防鸟玻璃') : h('span', { class: 'badge info' }, '普通玻璃'),
      ),
      h('div', { class: 'muted', style: 'margin:6px 0 10px' }, m.note || '无备注'),
      h('div', { class: 'grid-3' },
        this.stat('法向反射率 R0', `${(m.normalReflectance * 100).toFixed(1)}%`),
        this.stat('透射率 T', `${(m.transmittance * 100).toFixed(1)}%`),
        this.stat('等效折射率', m.ior.toFixed(3))),
      h('div', { class: 'muted', style: 'margin-top:8px' },
        m.pattern === 'none'
          ? '无防鸟图案'
          : `${m.pattern === 'dots' ? '点阵' : '条纹'} · 间距 ${m.patternSpacing}mm · 覆盖率 ${(m.patternCoverage * 100).toFixed(0)}%`),
      h('div', { class: 'muted', style: 'margin-top:4px' }, `使用中: ${usedCount} 块面板`),
      h('div', { style: 'display:flex;gap:8px;margin-top:12px' },
        h('button', { class: 'btn small', onClick: () => { this.editingId = m.id; this.renderEditor(); } }, '编辑'),
        h('button', {
          class: 'btn small ghost',
          onClick: () => this.duplicate(m),
        }, '复制'),
        h('button', {
          class: 'btn small danger',
          onClick: () => this.remove(m, usedCount),
        }, '删除'),
      ),
      this.editingId === m.id ? this.editor(m) : '',
    );
  }

  private stat(l: string, v: string): HTMLElement {
    return h('div', { class: 'stat', style: 'padding:8px 12px;min-width:0' },
      h('div', { class: 'v', style: 'font-size:17px' }, v),
      h('div', { class: 'l' }, l));
  }

  private editor(m: GlassMaterial): HTMLElement {
    const edit = (fn: (x: GlassMaterial) => void) =>
      store.update((p) => {
        const target = p.materials.find((x) => x.id === m.id);
        if (target) fn(target);
      });

    const patternSel = selectInput<PatternType>(
      m.pattern,
      [['none', '无图案'], ['dots', '点阵'], ['stripes', '条纹']],
      (v) => edit((x) => {
        x.pattern = v;
        x.birdSafe = v !== 'none' && x.patternSpacing <= (v === 'dots' ? 100 : 100);
      }),
    );

    return h('div', { class: 'card', style: 'background:var(--bg);margin-top:12px' },
      h('h2', {}, '材料参数'),
      label('名称', textInput(m.name, (v) => edit((x) => (x.name = v)))),
      h('div', { class: 'grid-2' },
        label('法向反射率 R0 (0..1)', numberInput(m.normalReflectance, 0.01, (v) => edit((x) => {
          x.normalReflectance = Math.min(0.95, Math.max(0.01, v));
          x.ior = iorFromR0(x.normalReflectance);
        }), 0.01, 0.95)),
        label('可见光透射率 (0..1)', numberInput(m.transmittance, 0.01, (v) => edit((x) => {
          x.transmittance = Math.min(0.99, Math.max(0.01, v));
        }), 0.01, 0.99)),
      ),
      h('div', { class: 'muted', style: 'margin:4px 0 10px' },
        `等效折射率由 R0 自动反推: n = (1+√R0)/(1−√R0) = ${m.ior.toFixed(3)}`),
      h('div', { class: 'grid-2' },
        label('镀膜颜色', h('input', {
          type: 'color', value: m.coatingColor,
          onChange: (e: Event) => edit((x) => (x.coatingColor = (e.target as HTMLInputElement).value)),
        } as Record<string, string | EventListener>)),
        label('镀膜着色强度', numberInput(m.coatingTint, 0.05, (v) => edit((x) => (x.coatingTint = Math.min(1, Math.max(0, v)))), 0, 1)),
      ),
      h('div', { class: 'grid-3', style: 'margin-top:10px' },
        label('防鸟图案', patternSel),
        label('图案间距 mm', numberInput(m.patternSpacing, 5, (v) => edit((x) => {
          x.patternSpacing = Math.max(10, v);
          x.birdSafe = x.pattern !== 'none' && x.patternSpacing <= 100;
        }), 10, 500)),
        label('图案覆盖率', numberInput(m.patternCoverage, 0.02, (v) => edit((x) => (x.patternCoverage = Math.min(0.9, Math.max(0.02, v)))), 0.02, 0.9)),
      ),
      h('div', { class: 'muted', style: 'margin:8px 0' },
        '标准参考: 点阵中心距 ≤100mm(2英寸规则), 条纹间距 ≤100mm 时判定为合规防鸟玻璃'),
      label('备注', h('textarea', {
        rows: 2,
        onChange: (e: Event) => edit((x) => (x.note = (e.target as HTMLTextAreaElement).value)),
      }, m.note || '')),
      h('div', { style: 'display:flex;gap:8px;margin-top:10px' },
        h('button', { class: 'btn small', onClick: () => { this.editingId = null; this.render(); toast('材料已保存', 'ok'); } }, '完成'),
      ),
    );
  }

  private renderEditor(): void {
    this.render();
  }

  private addMaterial(): void {
    const mat: GlassMaterial = {
      id: uid('mat'),
      name: `新玻璃 ${store.project!.materials.length + 1}`,
      normalReflectance: 0.1,
      transmittance: 0.8,
      ior: iorFromR0(0.1),
      coatingColor: '#9fb8c8',
      coatingTint: 0.2,
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
    };
    store.update((p) => p.materials.push(mat));
    this.editingId = mat.id;
    this.render();
  }

  private duplicate(m: GlassMaterial): void {
    const copy: GlassMaterial = { ...structuredClone(m), id: uid('mat'), name: `${m.name} 副本` };
    store.update((p) => p.materials.push(copy));
    this.render();
  }

  private remove(m: GlassMaterial, used: number): void {
    if (used > 0) {
      toast(`该材料正被 ${used} 块面板使用, 请先替换后再删除`, 'error');
      return;
    }
    if (!confirm(`删除材料「${m.name}」?`)) return;
    store.update((p) => (p.materials = p.materials.filter((x) => x.id !== m.id)));
    this.render();
  }
}
