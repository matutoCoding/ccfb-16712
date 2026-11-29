// 应用外壳: 顶栏 / 导航 / 页面路由 / 自动保存状态 / 首次种子
import './styles.css';
import { h, clear, toast } from './ui/dom';
import { store } from './core/store';
import { storage } from './core/storage';
import { seedMallProject, seedOfficeProject } from './core/seed';
import { ProjectsPage } from './pages/ProjectsPage';
import { BuildingPage } from './pages/BuildingPage';
import { GlassLibraryPage } from './pages/GlassLibraryPage';
import { ReflectionPage } from './pages/ReflectionPage';
import { RiskPage } from './pages/RiskPage';
import { MeasuresPage } from './pages/MeasuresPage';
import { SettingsPage } from './pages/SettingsPage';

export type PageId =
  | 'projects'
  | 'building'
  | 'glass'
  | 'reflection'
  | 'risk'
  | 'measures'
  | 'settings';

const NAV: Array<[PageId, string]> = [
  ['projects', '项目列表'],
  ['building', '建筑与环境'],
  ['glass', '玻璃库'],
  ['reflection', '反射分析'],
  ['risk', '风险评估'],
  ['measures', '措施方案'],
  ['settings', '设置'],
];

const SEED_FLAG = 'seeded_v1';

interface Page {
  el: HTMLElement;
  dispose?: () => void;
}

class AppShell {
  private page: PageId = 'projects';
  private container!: HTMLElement;
  private saveState!: HTMLElement;
  private saveDot!: HTMLElement;
  private projectChip!: HTMLElement;
  private current: Page | null = null;

  async boot(): Promise<void> {
    await this.ensureSeed();
    const root = document.getElementById('app')!;
    clear(root);

    this.projectChip = h('div', { class: 'project-chip' }, '未打开项目');
    this.saveDot = h('span', { class: 'dot' });
    this.saveState = h('div', { class: 'save-state' }, this.saveDot, h('span', {}, '已保存'));

    const nav = h(
      'nav',
      { class: 'nav' },
      ...NAV.map(([id, name]) =>
        h('button', {
          onClick: () => this.goto(id),
          dataset: { page: id },
        } as unknown as Record<string, string | EventListener>, name),
      ),
    );

    const topbar = h(
      'div',
      { class: 'topbar' },
      h('div', { class: 'brand' }, h('span', { class: 'logo' }, '◈'), '建筑玻璃防鸟撞评估'),
      this.projectChip,
      this.saveState,
    );
    this.container = h('main');
    root.append(topbar, nav, this.container);

    store.subscribe(() => this.renderChrome());
    this.renderChrome();
    this.goto('projects');
  }

  private async ensureSeed(): Promise<void> {
    const flagged = await storage.getKv<boolean>(SEED_FLAG);
    if (flagged) return;
    await storage.putProject(seedOfficeProject());
    await storage.putProject(seedMallProject());
    await storage.setKv(SEED_FLAG, true);
  }

  private renderChrome(): void {
    const p = store.project;
    if (p) {
      this.projectChip.innerHTML = '';
      this.projectChip.append(h('b', {}, p.meta.name), ` · ${p.panels.length} 块玻璃`);
    } else {
      this.projectChip.textContent = '未打开项目';
    }
    this.saveState.classList.toggle('saving', store.saving);
    this.saveState.querySelector('span:last-child')!.textContent = store.saving
      ? '保存中…'
      : store.project
        ? `已保存 ${store.lastSavedAt ? new Date(store.lastSavedAt).toLocaleTimeString() : ''}`
        : '就绪';

    document.querySelectorAll<HTMLButtonElement>('.nav button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === this.page);
      btn.disabled = btn.dataset.page !== 'projects' && !p;
    });
  }

  goto(page: PageId): void {
    if (page !== 'projects' && !store.project) {
      toast('请先打开或新建一个项目', 'error');
      return;
    }
    this.page = page;
    this.current?.dispose?.();
    clear(this.container);
    const el = this.renderPage(page);
    if (el) this.container.append(el);
    this.renderChrome();
  }

  private renderPage(page: PageId): HTMLElement | void {
    let p: Page;
    switch (page) {
      case 'projects':
        p = new ProjectsPage((id) => this.goto(id));
        break;
      case 'building':
        p = new BuildingPage();
        break;
      case 'glass':
        p = new GlassLibraryPage();
        break;
      case 'reflection':
        p = new ReflectionPage();
        break;
      case 'risk':
        p = new RiskPage();
        break;
      case 'measures':
        p = new MeasuresPage();
        break;
      case 'settings':
        p = new SettingsPage();
        break;
    }
    this.current = p;
    return p.el;
  }
}

new AppShell().boot().catch((e) => {
  console.error(e);
  toast(`启动失败: ${(e as Error).message}`, 'error');
});
