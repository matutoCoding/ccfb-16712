// 项目级工具条:名称编辑、复制、导出、手动保存
import { h, toast } from './dom';
import { store } from '../state/store';
import { navigate } from './router';

export function projectToolbar(): HTMLElement {
  const p = store.project!;
  const name = h('input', {
    type: 'text', value: p.meta.name, style: 'font-weight:600;min-width:220px',
    onchange: (e: Event) => {
      p.meta.name = (e.target as HTMLInputElement).value;
      store.emit();
    },
  }) as HTMLInputElement;
  const location = h('input', {
    type: 'text', value: p.meta.location, placeholder: '项目地点',
    onchange: (e: Event) => {
      p.meta.location = (e.target as HTMLInputElement).value;
      store.emit();
    },
  }) as HTMLInputElement;

  return h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      h('label', { class: 'field', style: 'min-width:240px' }, h('span', {}, '项目名称'), name),
      h('label', { class: 'field', style: 'min-width:220px' }, h('span', {}, '地点'), location),
      h('div', { style: 'flex:1' }),
      h('button', {
        onclick: async () => {
          await store.duplicate();
          toast('已复制为新项目', 'ok');
        },
      }, '复制项目'),
      h('button', { onclick: () => { store.exportCurrent(); toast('已导出项目 JSON', 'ok'); } }, '导出 JSON'),
      h('button', { class: 'primary', onclick: async () => { await store.flushSave(); toast('已保存到 IndexedDB', 'ok'); } }, '立即保存'),
      h('button', { class: 'small', onclick: () => navigate('projects') }, '返回列表'),
    ),
  );
}
