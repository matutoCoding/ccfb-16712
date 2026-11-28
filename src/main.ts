// 应用入口:外壳、导航、路由分发
import './styles.css';
import { h, mount } from './ui/dom';
import { currentRoute, navigate, onRouteChange, type Route } from './ui/router';
import { store } from './state/store';
import { projectsPage } from './pages/projects';
import { buildingPage } from './pages/building';
import { glassPage } from './pages/glass';
import { reflectionPage } from './pages/reflection';
import { riskPage } from './pages/risk';
import { measuresPage } from './pages/measures';
import { settingsPage } from './pages/settings';

const NAV: [Route, string, string][] = [
  ['projects', '项目列表', '🗂'],
  ['building', '建筑与环境', '🏢'],
  ['glass', '玻璃库', '🪟'],
  ['reflection', '反射分析', '🔍'],
  ['risk', '风险评估', '⚠'],
  ['measures', '措施方案', '🛠'],
  ['settings', '设置', '⚙'],
];

const app = document.getElementById('app')!;
let mainEl = h('main', {});

function renderShell(): void {
  const route = currentRoute();
  const nav = h('aside', {},
    h('div', { class: 'logo' }, '防鸟撞评估系统',
      h('small', {}, 'Bird-Strike Glass Assessment · WebGPU')),
    ...NAV.map(([r, label, icon]) =>
      h('button', {
        class: `nav-item ${r === route ? 'active' : ''}`,
        onclick: () => navigate(r),
      }, h('span', {}, icon), h('span', {}, label)),
    ),
    h('div', { class: 'spacer' }),
    h('div', { class: 'backend-badge' },
      '计算后端: ',
      h('b', {}, store.backend === 'webgpu' ? 'WebGPU' : 'CPU 兜底'),
      h('div', { class: 'muted' }, store.project ? `当前:${store.project.meta.name}` : '未打开项目')),
  );
  mount(app, nav, mainEl);
}

const PAGE_FACTORIES: Record<Route, () => HTMLElement> = {
  projects: projectsPage,
  building: buildingPage,
  glass: glassPage,
  reflection: reflectionPage,
  risk: riskPage,
  measures: measuresPage,
  settings: settingsPage,
};

function renderPage(): void {
  const route = currentRoute();
  // 项目相关页面在无项目时引导回列表
  if (route !== 'projects' && !store.project) {
    navigate('projects');
    return;
  }
  mainEl = h('main', {});
  renderShell();
  try {
    mainEl.append(PAGE_FACTORIES[route]());
  } catch (err) {
    console.error(err);
    mainEl.append(h('div', { class: 'card callout warn' }, `页面渲染失败:${(err as Error).message}`));
  }
}

store.subscribe(() => {
  // 项目数据变化时仅刷新外壳徽标,不强制重渲染页面(页面自行订阅局部刷新)
  renderShell();
});

onRouteChange(() => renderPage());
renderPage();

// 暴露给报告模块与控制台调试
declare global {
  interface Window { store: typeof store }
}
window.store = store;
