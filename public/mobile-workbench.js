import { mountThreadTools } from './mobile-thread-tools.js';

export const mobileWidth = '(max-width: 820px)';

export function initMobileWorkbench({ state, api, openProject, openChat, createChat, layoutChanged, onError }) {
  const media = matchMedia(mobileWidth);
  const $ = selector => document.querySelector(selector);
  const drawer = $('#mobile-nav');
  const tree = $('#mobile-project-tree');
  const model = $('#model-select');
  const badge = $('#model-badge');
  const fast = $('#fast-mode');
  const settings = $('#mobile-settings');
  const stop = $('#stop-turn');
  const originals = [badge, model, fast, stop].map(node => {
    const anchor = document.createComment('desktop position');
    node.before(anchor);
    return { node, anchor };
  });
  let view;
  let active = false;
  let tools;
  function close() {
    if (drawer.open) drawer.close();
  }
  function sync() {
    const next = media.matches && view === 'workbench';
    if (next === active) return;
    active = next;
    document.body.classList.toggle('boss-mobile-chat', active);
    if (active) {
      tools = mountThreadTools({ state, api });
      render();
      $('#mobile-model-slot').append(badge, model);
      $('#turn-controls').append(fast);
      $('.prompt-row').append(stop);
    } else {
      tools?.destroy(); tools = null;
      close();
      for (const { node, anchor } of originals) anchor.after(node);
      settings.setAttribute('aria-expanded', 'false');
    }
    layoutChanged();
  }
  function render() {
    tools?.sync();
    $('#mobile-thread-title').textContent = state.selectedChat?.title || '工作台';
    if (!drawer.open) return;
    const rows = document.createDocumentFragment();
    for (const project of state.projects) {
      const selected = project.id === state.selectedProject?.id;
      if (project.archived && !selected) continue;
      const section = document.createElement('section');
      const row = document.createElement('div');
      row.className = 'mobile-project-row';
      const name = document.createElement('button');
      name.textContent = project.name;
      name.setAttribute('aria-expanded', String(selected));
      name.addEventListener('click', () => {
        if (!selected) openProject(project).catch(onError);
      });
      const add = document.createElement('button');
      add.textContent = '＋';
      add.setAttribute('aria-label', '在' + project.name + '新建对话');
      add.disabled = Boolean(project.archived);
      add.addEventListener('click', () => createChat(project.id));
      row.append(name, add);
      section.append(row);
      if (selected) {
        const threads = document.createElement('div');
        threads.className = 'mobile-project-threads';
        section.append(threads);
        for (const chat of state.chats) {
          const button = document.createElement('button');
          button.className = 'mobile-thread';
          button.textContent = chat.title;
          const run = state.runningTurns.get(chat.id);
          if (run || chat.status === 'running') {
            const status = document.createElement('small');
            status.className = 'phone-run-status';
            status.textContent = run?.statusText?.includes('批准') ? '待批准' : '运行中';
            button.append(status);
          }
          if (state.selectedChat?.id === chat.id) button.setAttribute('aria-current', 'true');
          button.onclick = () => { close(); openChat(chat).catch(onError); };
          threads.append(button);
        }
        if (!state.chats.length && !project.archived) {
          const first = document.createElement('button');
          first.className = 'mobile-thread empty-thread';
          first.textContent = '＋ 建立第一段对话';
          first.onclick = () => createChat(project.id);
          threads.append(first);
        }
      }
      rows.append(section);
    }
    tree.replaceChildren(rows);
  }
  function openNavigation() {
    if (!drawer.open) drawer.showModal();
    render();
    drawer.scrollTop = 0;
  }
  $('#mobile-nav-open').addEventListener('click', openNavigation);
  $('#mobile-project-picker').addEventListener('click', openNavigation);
  $('#mobile-nav-close').addEventListener('click', close);
  drawer.addEventListener('click', event => {
    const shortcut = event.target.closest('[data-mobile-action]');
    if (shortcut) {
      close();
      document.getElementById(shortcut.dataset.mobileAction).click();
      return;
    }
    if (event.target !== drawer) return;
    const bounds = drawer.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX >= bounds.right || event.clientY < bounds.top || event.clientY >= bounds.bottom) close();
  });
  settings.addEventListener('click', () => {
    settings.setAttribute('aria-expanded', String(settings.getAttribute('aria-expanded') !== 'true'));
  });
  media.addEventListener('change', sync);
  return { close, openNavigation, render, get active() { return active; }, setView(value) { view = value; sync(); } };
}
