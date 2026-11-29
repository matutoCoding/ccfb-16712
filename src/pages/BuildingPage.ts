// 建筑与环境页: OBJ 导入、玻璃面板管理、树木/水体简模摆放
import { h, clear, toast, label, numberInput, textInput } from '../ui/dom';
import { store } from '../core/store';
import { parseObj } from '../core/objParser';
import { uid, orientationOf, quadNormal } from '../core/math';
import type { GlassPanel, TreeModel, Vec3, WaterBody } from '../types';
import { Viewport3D } from '../ui/Viewport3D';
import { analysis } from '../core/analysisService';

export class BuildingPage {
  el: HTMLElement;
  private viewport: Viewport3D;
  private side: HTMLElement;
  private tab: 'panels' | 'env' | 'obj' = 'panels';

  constructor() {
    this.viewport = new Viewport3D();
    this.side = h('div', { class: 'side-panel' });
    this.el = h('div', { class: 'workspace wide' }, this.side, this.viewport.el);
    void this.viewport.init().then(() => {
      this.viewport.frameProject(store.project!);
      this.viewport.setScene(store.project!, analysis.lastResults);
      this.viewport.onSelect = () => this.renderSide();
    });
    store.subscribe(() => {
      if (store.project) this.viewport.setScene(store.project, analysis.lastResults);
    });
    this.renderSide();
  }

  private renderSide(): void {
    clear(this.side);
    const p = store.project!;
    this.side.append(
      h(
        'div',
        { class: 'toolbar', style: 'margin:0 0 12px' },
        ...([
          ['panels', `玻璃面 ${p.panels.length}`],
          ['env', `树木 ${p.trees.length} / 水体 ${p.waters.length}`],
          ['obj', 'OBJ 导入'],
        ] as const).map(([id, name]) =>
          h('button', {
            class: `btn small ${this.tab === id ? '' : 'ghost'}`,
            onClick: () => { this.tab = id; this.renderSide(); },
          }, name),
        ),
      ),
    );
    if (this.tab === 'panels') this.renderPanels();
    if (this.tab === 'env') this.renderEnv();
    if (this.tab === 'obj') this.renderObj();
  }

  // ---------- 玻璃面板 ----------
  private renderPanels(): void {
    const p = store.project!;
    const selectedId = this.viewport.selectedPanelId;

    const addFacade = h('button', { class: 'btn small', style: 'margin-bottom:10px', onClick: () => this.addFacade() }, '+ 按立面批量生成玻璃面');
    const addSingle = h('button', { class: 'btn small ghost', style: 'margin-bottom:10px', onClick: () => this.addSinglePanel() }, '+ 手动添加单块');
    this.side.append(addFacade, addSingle);

    const tableWrap = h('div', { class: 'scroll-x' }, h('table', { class: 'compact' },
      h('thead', {}, h('tr', {}, h('th', {}, '名称'), h('th', { class: 'num' }, '楼层'), h('th', {}, '标记'), h('th', {}, ''))),
      h('tbody', {}, ...p.panels.map((panel) => {
        const tr = h('tr', {
          style: panel.id === selectedId ? 'background:rgba(77,163,255,.12)' : '',
          onClick: () => { this.viewport.selectedPanelId = panel.id; this.renderSide(); },
        },
          h('td', {}, panel.name),
          h('td', { class: 'num' }, String(panel.floor)),
          h('td', {}, this.flags(panel)),
          h('td', {}, h('button', { class: 'btn small danger', onClick: () => this.deletePanel(panel.id) }, '删')),
        );
        return tr;
      })),
    ));
    this.side.append(tableWrap);

    const sel = p.panels.find((x) => x.id === selectedId);
    if (sel) this.side.append(this.panelEditor(sel));
  }

  private flags(panel: GlassPanel): HTMLElement {
    const tags: HTMLElement[] = [];
    if (panel.isCorner) tags.push(h('span', { class: 'badge info', style: 'margin-right:4px' }, '转角'));
    if (panel.isCorridor) tags.push(h('span', { class: 'badge high' }, '连廊'));
    return h('span', {}, ...tags);
  }

  private panelEditor(panel: GlassPanel): HTMLElement {
    const matSel = h('select');
    for (const m of store.project!.materials) {
      const opt = h('option', { value: m.id }, m.name);
      if (m.id === panel.materialId) opt.selected = true;
      matSel.append(opt);
    }
    matSel.addEventListener('change', () => store.update((p) => {
      const target = p.panels.find((x) => x.id === panel.id)!;
      target.materialId = matSel.value;
    }));

    return h('div', { class: 'card', style: 'margin-top:14px' },
      h('h2', {}, `编辑: ${panel.name}`),
      label('材料', matSel),
      label('楼层', numberInput(panel.floor, 1, (v) => store.update((p) => {
        p.panels.find((x) => x.id === panel.id)!.floor = Math.max(1, Math.round(v));
      }), 1, 200)),
      h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:8px' },
        h('input', {
          type: 'checkbox',
          ...(panel.isCorner ? { checked: '' } : {}),
          onChange: () => store.update((p) => {
            const t = p.panels.find((x) => x.id === panel.id)!;
            t.isCorner = !t.isCorner;
          }),
        } as Record<string, string | EventListener>),
        '转角玻璃(高风险)'),
      h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:8px' },
        h('input', {
          type: 'checkbox',
          ...(panel.isCorridor ? { checked: '' } : {}),
          onChange: () => store.update((p) => {
            const t = p.panels.find((x) => x.id === panel.id)!;
            t.isCorridor = !t.isCorridor;
          }),
        } as Record<string, string | EventListener>),
        '连廊/可看穿玻璃(致命点)'),
      h('div', { class: 'muted mono', style: 'margin-top:8px' },
        `法线 (${panel.normal.map((n) => n.toFixed(2)).join(', ')}) · 朝向 ${panel.orientation}`),
    );
  }

  private deletePanel(id: string): void {
    store.update((p) => {
      p.panels = p.panels.filter((x) => x.id !== id);
    });
    if (this.viewport.selectedPanelId === id) this.viewport.selectedPanelId = null;
    this.renderSide();
  }

  private addFacade(): void {
    const length = Number(prompt('立面长度 (m)', '40'));
    const floors = Number(prompt('楼层数', '10'));
    const bays = Number(prompt('跨数(每跨一块玻璃)', '10'));
    const side = prompt('朝向: south 南 / north 北 / east 东 / west 西', 'south');
    if (![length, floors, bays].every(Number.isFinite) || !side) return;
    const matId = store.project!.materials[0]?.id;
    if (!matId) { toast('请先在玻璃库添加材料', 'error'); return; }
    const fh = store.project!.settings.defaultFloorHeight;
    const bayW = length / bays;
    const newPanels: GlassPanel[] = [];
    for (let f = 0; f < floors; f++) {
      for (let b = 0; b < bays; b++) {
        const t0 = -length / 2 + b * bayW;
        const t1 = t0 + bayW;
        const ya = f * fh, yb = ya + fh;
        let pts: [Vec3, Vec3, Vec3, Vec3];
        if (side === 'south') pts = [[t0, ya, 0], [t1, ya, 0], [t1, yb, 0], [t0, yb, 0]];
        else if (side === 'north') pts = [[t1, ya, 0], [t0, ya, 0], [t0, yb, 0], [t1, yb, 0]];
        else if (side === 'east') pts = [[0, ya, t0], [0, ya, t1], [0, yb, t1], [0, yb, t0]];
        else pts = [[0, ya, t1], [0, ya, t0], [0, yb, t0], [0, yb, t1]];
        const normal = quadNormal(pts);
        newPanels.push({
          id: uid('pnl'), name: `${side} ${f + 1}层-${b + 1}`, materialId: matId,
          points: pts, normal, floor: f + 1, orientation: orientationOf(normal),
          isCorner: b === 0 || b === bays - 1, isCorridor: false,
        });
      }
    }
    store.update((p) => p.panels.push(...newPanels));
    toast(`已生成 ${newPanels.length} 块玻璃`, 'ok');
    this.renderSide();
  }

  private addSinglePanel(): void {
    const matId = store.project!.materials[0]?.id;
    if (!matId) { toast('请先在玻璃库添加材料', 'error'); return; }
    const pts: [Vec3, Vec3, Vec3, Vec3] = [[-3, 3, 10], [3, 3, 10], [3, 6.6, 10], [-3, 6.6, 10]];
    const normal = quadNormal(pts);
    const panel: GlassPanel = {
      id: uid('pnl'), name: `手动玻璃 ${store.project!.panels.length + 1}`, materialId: matId,
      points: pts, normal, floor: 1, orientation: orientationOf(normal), isCorner: false, isCorridor: false,
    };
    store.update((p) => p.panels.push(panel));
    this.renderSide();
  }

  // ---------- 环境 ----------
  private renderEnv(): void {
    const p = store.project!;
    this.side.append(
      h('h3', {}, '树木简模(树冠球+树干)'),
      h('button', { class: 'btn small', onClick: () => this.addTree() }, '+ 添加树木'),
    );
    const treeRows = p.trees.map((t) => h('tr', {},
      h('td', {}, t.name),
      h('td', { class: 'num mono' }, `${t.position[0].toFixed(1)}, ${t.position[2].toFixed(1)}`),
      h('td', { class: 'num' }, `${t.radius}m`),
      h('td', {}, h('button', { class: 'btn small danger', onClick: () => this.deleteTree(t.id) }, '删')),
    ));
    this.side.append(h('div', { class: 'scroll-x' }, h('table', { class: 'compact' },
      h('thead', {}, h('tr', {}, h('th', {}, '名称'), h('th', {}, 'X/Z'), h('th', { class: 'num' }, '冠径'), h('th', {}))),
      h('tbody', {}, ...treeRows))));

    const lastTree = p.trees[p.trees.length - 1];
    if (lastTree) this.side.append(this.treeEditor(lastTree));

    this.side.append(
      h('h3', { style: 'margin-top:18px' }, '水体(矩形简模)'),
      h('button', { class: 'btn small', onClick: () => this.addWater() }, '+ 添加水体'),
    );
    const waterRows = p.waters.map((w) => h('tr', {},
      h('td', {}, w.name),
      h('td', { class: 'num mono' }, `${w.size[0]}×${w.size[2]}m`),
      h('td', {}, h('button', { class: 'btn small danger', onClick: () => this.deleteWater(w.id) }, '删')),
    ));
    this.side.append(h('div', { class: 'scroll-x' }, h('table', { class: 'compact' },
      h('tbody', {}, ...waterRows))));
    const lastWater = p.waters[p.waters.length - 1];
    if (lastWater) this.side.append(this.waterEditor(lastWater));
  }

  private treeEditor(t: TreeModel): HTMLElement {
    const edit = (fn: (x: TreeModel) => void) => store.update((p) => {
      const target = p.trees.find((x) => x.id === t.id);
      if (target) fn(target);
    });
    return h('div', { class: 'card' },
      h('h2', {}, `编辑 ${t.name}`),
      label('名称', textInput(t.name, (v) => edit((x) => (x.name = v)))),
      h('div', { class: 'grid-3' },
        label('X (m)', numberInput(t.position[0], 0.5, (v) => edit((x) => (x.position[0] = v)))),
        label('Z (m)', numberInput(t.position[2], 0.5, (v) => edit((x) => (x.position[2] = v)))),
        label('树冠半径', numberInput(t.radius, 0.5, (v) => edit((x) => (x.radius = Math.max(0.5, v))), 0.5))),
      h('div', { class: 'grid-3' },
        label('树高', numberInput(t.height, 0.5, (v) => edit((x) => (x.height = Math.max(t.trunkHeight + 1, v))))),
        label('树干高', numberInput(t.trunkHeight, 0.5, (v) => edit((x) => (x.trunkHeight = Math.max(0.5, v)))))),
    );
  }

  private waterEditor(w: WaterBody): HTMLElement {
    const edit = (fn: (x: WaterBody) => void) => store.update((p) => {
      const target = p.waters.find((x) => x.id === w.id);
      if (target) fn(target);
    });
    return h('div', { class: 'card' },
      h('h2', {}, `编辑 ${w.name}`),
      label('名称', textInput(w.name, (v) => edit((x) => (x.name = v)))),
      h('div', { class: 'grid-3' },
        label('中心 X', numberInput(w.center[0], 1, (v) => edit((x) => (x.center[0] = v)))),
        label('中心 Z', numberInput(w.center[2], 1, (v) => edit((x) => (x.center[2] = v)))),
        label('长度 (m)', numberInput(w.size[0], 1, (v) => edit((x) => (x.size[0] = Math.max(1, v)))))),
      h('div', { class: 'grid-3' },
        label('宽度 (m)', numberInput(w.size[2], 1, (v) => edit((x) => (x.size[2] = Math.max(1, v)))))),
    );
  }

  private addTree(): void {
    const id = uid('tree');
    const trunk = 2.5, height = 9, radius = 3.5;
    const tree: TreeModel = {
      id, name: `乔木 ${store.project!.trees.length + 1}`,
      position: [0, trunk + (height - trunk) / 2, 20], radius, height, trunkHeight: trunk,
    };
    store.update((p) => p.trees.push(tree));
    this.renderSide();
  }

  private deleteTree(id: string): void {
    store.update((p) => (p.trees = p.trees.filter((t) => t.id !== id)));
    this.renderSide();
  }

  private addWater(): void {
    const water: WaterBody = {
      id: uid('water'), name: `水体 ${store.project!.waters.length + 1}`,
      center: [0, -0.3, 60], size: [60, 0.6, 30],
    };
    store.update((p) => p.waters.push(water));
    this.renderSide();
  }

  private deleteWater(id: string): void {
    store.update((p) => (p.waters = p.waters.filter((w) => w.id !== id)));
    this.renderSide();
  }

  // ---------- OBJ ----------
  private renderObj(): void {
    const mesh = store.project!.mesh;
    this.side.append(
      h('div', { class: 'card' },
        h('h2', {}, 'OBJ 体块导入'),
        h('p', { class: 'muted' }, '支持 v / vn / f 面定义。导入的网格作为建筑实体代理(AABB), 用于反射射线求交与场景渲染; 玻璃幕墙仍需在「玻璃面」页单独标出。'),
        h('button', { class: 'btn', onClick: () => this.importObj() }, '选择 .obj 文件…'),
        h('div', { style: 'margin-top:12px' }, mesh
          ? h('div', { class: 'muted' }, `已导入: ${mesh.boxes.length} 个体块代理, ${mesh.indices.length} 个三角形`)
          : h('div', { class: 'muted' }, '尚未导入 OBJ(示例项目使用内置体块)')),
        mesh ? h('button', { class: 'btn ghost small', style: 'margin-top:8px', onClick: () => {
          store.update((p) => (p.mesh = null));
          this.renderSide();
        } }, '移除体块') : '',
      ),
      h('div', { class: 'card' },
        h('h2', {}, '工作流说明'),
        h('ol', { class: 'muted', style: 'padding-left:18px;line-height:1.9' },
          h('li', {}, '从建模软件导出简化 OBJ(建筑主体即可)'),
          h('li', {}, '导入后系统自动生成包围盒作为反射遮挡代理'),
          h('li', {}, '在「玻璃面」按立面批量标出幕墙分格, 指定材料'),
          h('li', {}, '勾选转角/连廊标记, 摆放周边树木与水体'),
          h('li', {}, '进入反射分析与风险评估查看 GPU 计算结果'),
        ),
      ),
    );
  }

  private importObj(): void {
    const input = h('input', { type: 'file', accept: '.obj' } as Record<string, string | EventListener>);
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const mesh = parseObj(String(reader.result));
          if (!mesh.indices.length) throw new Error('未解析到任何面');
          store.update((p) => (p.mesh = mesh));
          toast(`OBJ 导入成功: ${mesh.indices.length / 3} 个三角形`, 'ok');
          this.renderSide();
        } catch (e) {
          toast(`OBJ 解析失败: ${(e as Error).message}`, 'error');
        }
      };
      reader.readAsText(file);
    });
    input.click();
  }

  dispose(): void {
    this.viewport.dispose();
  }
}
