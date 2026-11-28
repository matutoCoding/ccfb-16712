// 项目列表页
import { h } from '../ui/dom';
import { navigate } from '../ui/router';
import { store } from '../state/store';
import type { ProjectMeta } from '../core/types';
import { toast } from '../ui/dom';

export function projectsPage(): HTMLElement {
  const grid = h('div', { class: 'grid cols-3', id: 'project-grid' },
    h('div', { class: 'muted' }, '加载中…'));

  async function refresh(): Promise<void> {
    const metas = await store.list();
    grid.replaceChildren(...metas.map(card));
    if (!metas.length) {
      grid.append(h('div', { class: 'card muted' }, '还没有项目,点击上方按钮创建两个内置测试项目。'));
    }
  }

  function card(meta: ProjectMeta): HTMLElement {
    return h('div', { class: 'card project-card', onclick: () => open(meta.id) },
      h('h3', {}, meta.name),
      h('div', { class: 'meta' },
        h('div', {}, `📍 ${meta.location || '未填写地点'}`),
        h('div', {}, `🕐 更新:${new Date(meta.updatedAt).toLocaleString('zh-CN')}`),
        h('div', {}, `📄 创建:${new Date(meta.createdAt).toLocaleDateString('zh-CN')}`),
      ),
      h('div', { class: 'toolbar', style: 'margin-top:12px' },
        h('button', {
          class: 'small', onclick: (e: Event) => { e.stopPropagation(); open(meta.id); },
        }, '打开'),
        h('button', {
          class: 'small danger', onclick: async (e: Event) => {
            e.stopPropagation();
            if (!confirm(`确定删除项目「${meta.name}」?`)) return;
            await store.remove(meta.id);
            toast('项目已删除', 'ok');
            refresh();
          },
        }, '删除'),
      ),
    );
  }

  async function open(id: string): Promise<void> {
    await store.open(id);
    navigate('building');
  }

  async function create(kind: 'office' | 'mall'): Promise<void> {
    const p = store.create(kind);
    await store.flushSave();
    toast(`已创建测试项目:${p.meta.name}`, 'ok');
    refresh();
  }

  const fileInput = h('input', {
    type: 'file', accept: '.json', style: 'display:none',
    onchange: async () => {
      const file = (fileInput as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        await store.import(file);
        toast('项目导入成功', 'ok');
        refresh();
      } catch (err) {
        toast(`导入失败:${(err as Error).message}`, 'error');
      }
    },
  }) as HTMLInputElement;

  const head = h('div', { class: 'page-head' },
    h('h2', {}, '项目列表'),
    h('span', { class: 'sub' }, '项目数据保存在浏览器 IndexedDB,编辑后 500ms 自动保存,可导出 JSON 分享给他人'),
  );
  const actions = h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      h('button', { class: 'primary', onclick: () => create('office') }, '新建:临湖办公楼(测试项目一)'),
      h('button', { class: 'primary', onclick: () => create('mall') }, '新建:玻璃连廊商场(测试项目二)'),
      h('button', { onclick: () => fileInput.click() }, '导入项目 JSON'),
      fileInput,
    ),
    h('div', { class: 'divider' }),
    h('div', { class: 'muted small-text' },
      '复制项目、导出 JSON 请在打开项目后,于本页右上角操作区使用。'),
  );

  void refresh();
  return h('div', {}, head, actions, grid);
}
