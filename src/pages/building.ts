// 建筑与环境页:OBJ 导入、体块管理、玻璃面板标记、环境简模摆放
import { h, labeled, numInput, select, toast } from '../ui/dom';
import { projectToolbar } from '../ui/toolbar';
import { createViewport, type ViewportHandle } from '../ui/viewport';
import { store } from '../state/store';
import { parseOBJ } from '../core/obj';
import { markSpecialPanels } from '../core/geometry';
import { uid, azimuthToDir } from '../core/math';
import type { EnvElement, EnvKind, GlassPanel } from '../core/types';

export function buildingPage(): HTMLElement {
  const p = store.project!;
  const view = createViewport({ onPick: (id) => selectPanel(id) });
  let selectedId: string | null = null;

  const detail = h('div', { class: 'card' }, h('div', { class: 'muted' }, '在 3D 视图中点击一块玻璃查看/编辑参数。'));

  function selectPanel(id: string | null): void {
    selectedId = id;
    if (view.renderer()) view.renderer()!.selectedPanelId = id;
    renderDetail();
  }

  function renderDetail(): void {
    const panel = p.panels.find((x) => x.id === selectedId);
    if (!panel) {
      detail.replaceChildren(h('div', { class: 'muted' }, '在 3D 视图中点击一块玻璃查看/编辑参数。'));
      return;
    }
    const glassOptions: [string, string][] = p.glassLibrary.map((g) => [g.id, g.name]);
    detail.replaceChildren(
      h('h3', {}, '玻璃面板参数'),
      h('div', { class: 'kv' },
        h('b', {}, '面板 ID'), h('span', {}, panel.id),
        h('b', {}, '立面朝向'), h('span', {}, `${panel.facadeAzimuth}° (${azimuthText(panel.facadeAzimuth)})`),
        h('b', {}, '楼层'), h('span', {}, `第 ${panel.floor} 层`),
        h('b', {}, '尺寸'), h('span', {}, `${panel.width.toFixed(2)}m × ${panel.height.toFixed(2)}m = ${(panel.width * panel.height).toFixed(2)}㎡`),
        h('b', {}, '特殊标记'), h('span', {}, panel.seeThrough ? `⚠ ${panel.seeThroughReason ?? '转角/连廊'}` : '普通面板'),
      ),
      h('div', { class: 'divider' }),
      h('div', { class: 'grid cols-2' },
        labeled('宽度 (m)', numInput(panel.width, 0.1, (v) => { panel.width = v; commit(); })),
        labeled('高度 (m)', numInput(panel.height, 0.1, (v) => { panel.height = v; commit(); })),
        labeled('楼层', numInput(panel.floor, 1, (v) => { panel.floor = Math.round(v); commit(); })),
        labeled('玻璃类型', select(glassOptions, panel.glassId, (v) => { panel.glassId = v; commit(); })),
      ),
      h('div', { class: 'divider' }),
      h('div', { class: 'toolbar' },
        h('button', { class: 'small danger', onclick: () => {
          p.panels = p.panels.filter((x) => x.id !== panel.id);
          selectedId = null;
          commit();
        } }, '删除该面板'),
      ),
    );
  }

  function commit(): void {
    markSpecialPanels(p.panels, p.settings);
    store.emit();
    view.renderer()?.setProject(p);
    renderDetail();
  }

  // ---------- OBJ 导入 ----------
  const objInput = h('input', {
    type: 'file', accept: '.obj', style: 'display:none',
    onchange: async () => {
      const file = (objInput as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const mass = parseOBJ(await file.text(), file.name.replace(/\.obj$/i, ''));
        p.masses.push(mass);
        toast(`已导入体块:${mass.positions.length / 9} 个三角面`, 'ok');
        store.emit();
        view.renderer()?.setProject(p);
      } catch (err) {
        toast(`OBJ 解析失败:${(err as Error).message}`, 'error');
      }
    },
  }) as HTMLInputElement;

  // ---------- 玻璃面标记:在立面表面铺分格 ----------
  const wallX = numInput(0, 0.5, () => undefined);
  const wallZ = numInput(10, 0.5, () => undefined);
  const wallLen = numInput(20, 0.5, () => undefined);
  const wallH = numInput(30, 0.5, () => undefined);
  const bays = numInput(8, 1, () => undefined);
  const floors = numInput(8, 1, () => undefined);
  const floorH = numInput(3.6, 0.1, () => undefined);
  const azSel = select([
    ['180', '南 (法线 +z)'], ['0', '北 (法线 -z)'],
    ['90', '东 (法线 +x)'], ['270', '西 (法线 -x)'],
  ], '180', () => undefined);
  const glassSel = select(p.glassLibrary.map((g) => [g.id, g.name] as [string, string]), p.glassLibrary[0]?.id ?? '', () => undefined);

  function addFacade(): void {
    const az = Number((azSel as HTMLSelectElement).value);
    const n = azimuthToDir(az); // 水平法线
    const len = Number((wallLen as HTMLInputElement).value);
    const height = Number((wallH as HTMLInputElement).value);
    const nBays = Math.round(Number((bays as HTMLInputElement).value));
    const nFloors = Math.round(Number((floors as HTMLInputElement).value));
    const fH = Number((floorH as HTMLInputElement).value);
    const x0 = Number((wallX as HTMLInputElement).value);
    const z0 = Number((wallZ as HTMLInputElement).value);
    const bayW = len / nBays;
    // 切线:南/北立面沿 x,东/西立面沿 z
    const tx = Math.abs(n[0]) > 0.5 ? 0 : n[2] > 0 ? 1 : -1;
    const tz = Math.abs(n[0]) > 0.5 ? (n[0] > 0 ? 1 : -1) : 0;
    const glassId = (glassSel as HTMLSelectElement).value;
    const added: GlassPanel[] = [];
    for (let f = 0; f < nFloors; f++) {
      const y = f * fH + fH * 0.45;
      if (y > height) break;
      for (let b = 0; b < nBays; b++) {
        const t = -len / 2 + bayW * (b + 0.5);
        added.push({
          id: uid('pnl'),
          center: [x0 + tx * t, y, z0 + tz * t],
          normal: [n[0], 0, n[2]],
          width: bayW * 0.92,
          height: fH * 0.72,
          glassId,
          facadeAzimuth: az,
          floor: f + 1,
        });
      }
    }
    p.panels.push(...added);
    markSpecialPanels(p.panels, p.settings);
    toast(`已标记 ${added.length} 块玻璃面`, 'ok');
    store.emit();
    view.renderer()?.setProject(p);
  }

  // ---------- 环境摆放 ----------
  const envKind = select([['tree', '乔木'], ['shrub', '灌木'], ['water', '水体']] as [string, string][], 'tree', () => undefined);
  const envX = numInput(15, 0.5, () => undefined);
  const envZ = numInput(15, 0.5, () => undefined);
  const envR = numInput(2.2, 0.1, () => undefined);
  const envH = numInput(7, 0.1, () => undefined);

  function addEnv(): void {
    const kind = (envKind as HTMLSelectElement).value as EnvKind;
    const el: EnvElement = {
      id: uid('env'),
      kind,
      position: [Number((envX as HTMLInputElement).value), 0, Number((envZ as HTMLInputElement).value)],
      radius: Number((envR as HTMLInputElement).value),
      height: kind === 'water' ? 0 : Number((envH as HTMLInputElement).value),
      halfExtents: kind === 'water' ? [Number((envR as HTMLInputElement).value), 0.15, Number((envR as HTMLInputElement).value) * 1.6] : undefined,
    };
    p.environment.push(el);
    toast('已添加环境简模', 'ok');
    store.emit();
    view.renderer()?.setProject(p);
    renderEnvList();
  }

  const envList = h('div', {});
  function renderEnvList(): void {
    envList.replaceChildren(
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {},
            h('th', {}, '类型'), h('th', { class: 'num' }, 'X'), h('th', { class: 'num' }, 'Z'),
            h('th', { class: 'num' }, '半径/半宽'), h('th', { class: 'num' }, '高度'), h('th', {}, '操作'))),
          h('tbody', {}, ...p.environment.map((e) =>
            h('tr', {},
              h('td', {}, kindLabel(e.kind)),
              h('td', { class: 'num' }, e.position[0].toFixed(1)),
              h('td', { class: 'num' }, e.position[2].toFixed(1)),
              h('td', { class: 'num' }, e.radius.toFixed(1)),
              h('td', { class: 'num' }, e.height.toFixed(1)),
              h('td', {}, h('button', {
                class: 'small danger', onclick: () => {
                  p.environment = p.environment.filter((x) => x.id !== e.id);
                  store.emit(); view.renderer()?.setProject(p); renderEnvList();
                },
              }, '删除')),
            ))),
        ),
      ),
    );
  }

  const massList = h('div', { class: 'muted small-text' },
    `当前体块 ${p.masses.length} 个 · 玻璃面板 ${p.panels.length} 块 · 环境元素 ${p.environment.length} 个`);

  return h('div', {},
    projectToolbar(),
    h('div', { class: 'page-head' },
      h('h2', {}, '建筑与环境'),
      h('span', { class: 'sub' }, '导入 OBJ 体块、标记玻璃幕墙分格、摆放树木与水体简模')),
    view.root,
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card' },
        h('h3', {}, '建筑体块(OBJ)'),
        h('div', { class: 'toolbar' },
          h('button', { onclick: () => objInput.click() }, '导入 OBJ 体块'),
          objInput,
          h('button', { class: 'small danger', onclick: () => {
            p.masses = []; store.emit(); view.renderer()?.setProject(p);
          } }, '清空体块'),
        ),
        h('div', { class: 'divider' }),
        massList,
        h('div', { class: 'divider' }),
        h('h3', {}, '标记玻璃幕墙分格'),
        h('div', { class: 'grid cols-2' },
          labeled('立面朝向', azSel),
          labeled('玻璃类型', glassSel),
          labeled('基点 X (m)', wallX),
          labeled('基点 Z (m)', wallZ),
          labeled('立面总长 (m)', wallLen),
          labeled('立面总高 (m)', wallH),
          labeled('横向分格数', bays),
          labeled('楼层数', floors),
          labeled('层高 (m)', floorH),
        ),
        h('div', { class: 'divider' }),
        h('button', { class: 'primary', onclick: addFacade }, '在该立面铺玻璃分格'),
        h('div', { class: 'divider' }),
        h('div', { class: 'toolbar' },
          h('button', { class: 'small danger', onclick: () => {
            p.panels = []; selectedId = null; commit();
          } }, '清空全部玻璃面板'),
        ),
      ),
      h('div', {},
        detail,
        h('div', { class: 'card' },
          h('h3', {}, '环境简模摆放'),
          h('div', { class: 'grid cols-3' },
            labeled('类型', envKind),
            labeled('X (m)', envX),
            labeled('Z (m)', envZ),
            labeled('冠幅/半宽 (m)', envR),
            labeled('高度 (m)', envH),
          ),
          h('div', { class: 'divider' }),
          h('button', { class: 'primary', onclick: addEnv }, '添加到场景'),
          h('div', { class: 'divider' }),
          envList,
        ),
      ),
    ),
  );
}

function azimuthText(az: number): string {
  const dirs: [number, string][] = [[0, '北'], [90, '东'], [180, '南'], [270, '西']];
  const hit = dirs.find(([a]) => a === az);
  return hit ? hit[1] : `${az}°`;
}
function kindLabel(k: EnvKind): string {
  return k === 'tree' ? '乔木' : k === 'shrub' ? '灌木' : '水体';
}
