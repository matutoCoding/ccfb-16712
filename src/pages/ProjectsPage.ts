// 项目列表页
import type { PageId } from '../main';
import type { Project } from '../types';
import { h, clear, toast } from '../ui/dom';
import { storage, type ProjectSummary } from '../core/storage';
import { store } from '../core/store';

export class ProjectsPage {
  el: HTMLElement;
  private listEl: HTMLElement;
  constructor(private gotoPage: (p: PageId) => void) {
    this.listEl = h('div', { class: 'project-grid' });
    this.el = h(
      'div',
      {},
      h(
        'div',
        { class: 'toolbar' },
        h('h2', { style: 'margin:0;margin-right:auto' }, '评估项目'),
        h('button', { class: 'btn', onClick: () => this.createProject() }, '+ 新建项目'),
        h('button', { class: 'btn ghost', onClick: () => this.importProject() }, '导入项目 JSON'),
      ),
      this.listEl,
    );
    void this.refresh();
  }

  private async refresh(): Promise<void> {
    const items = await storage.listProjects();
    clear(this.listEl);
    if (!items.length) {
      this.listEl.append(h('div', { class: 'empty' }, '还没有项目, 点击「新建项目」开始'));
      return;
    }
    for (const item of items) this.listEl.append(this.card(item));
  }

  private card(item: ProjectSummary): HTMLElement {
    return h(
      'div',
      { class: 'project-card', onClick: () => this.open(item.id) },
      h('h3', {}, item.name),
      h(
        'div',
        { class: 'meta' },
        h('div', {}, `📍 ${item.location || '未设置地点'}`),
        h('div', {}, `玻璃面板: ${item.panelCount} 块`),
        h('div', {}, `更新: ${new Date(item.updatedAt).toLocaleString()}`),
        item.description ? h('div', { style: 'margin-top:6px;color:var(--fg)' }, item.description) : '',
      ),
      h(
        'div',
        { class: 'project-actions' },
        h('button', {
          class: 'btn small',
          onClick: (e: Event) => { e.stopPropagation(); void this.open(item.id); },
        }, '打开'),
        h('button', {
          class: 'btn small ghost',
          onClick: (e: Event) => { e.stopPropagation(); void this.duplicate(item.id); },
        }, '复制'),
        h('button', {
          class: 'btn small ghost',
          onClick: (e: Event) => { e.stopPropagation(); void this.exportOne(item.id); },
        }, '导出'),
        h('button', {
          class: 'btn small danger',
          onClick: (e: Event) => { e.stopPropagation(); void this.remove(item); },
        }, '删除'),
      ),
    );
  }

  private async createProject(): Promise<void> {
    const name = prompt('项目名称', `新项目 ${new Date().toLocaleDateString()}`);
    if (!name) return;
    await store.create(name);
    toast('项目已创建', 'ok');
    this.gotoPage('building');
  }

  private async open(id: string): Promise<void> {
    await store.load(id);
    this.gotoPage('building');
  }

  private async duplicate(id: string): Promise<void> {
    const p = await storage.getProject(id);
    if (!p) return;
    await store.openFromData(p, true);
    toast('项目已复制', 'ok');
    void this.refresh();
  }

  private async exportOne(id: string): Promise<void> {
    const p = await storage.getProject(id);
    if (!p) return;
    storage.exportProjectFile(p);
    toast('已导出 JSON 文件', 'ok');
  }

  private async remove(item: ProjectSummary): Promise<void> {
    if (!confirm(`确认删除项目「${item.name}」? 此操作不可恢复。`)) return;
    await storage.deleteProject(item.id);
    if (store.project?.meta.id === item.id) store.close();
    toast('项目已删除');
    void this.refresh();
  }

  private importProject(): void {
    const input = h('input', { type: 'file', accept: '.json,application/json' } as Record<string, string | EventListener>);
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const data = await storage.importProjectFile(file);
        await store.openFromData(data, true);
        toast(`已导入「${data.meta.name}」`, 'ok');
        void this.refresh();
      } catch (e) {
        toast(`导入失败: ${(e as Error).message}`, 'error');
      }
    });
    input.click();
  }
}

export type { Project };
