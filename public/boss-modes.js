const names = { deepseek: 'DeepSeek', minimax: 'MiniMax', doubao: '豆包', codex: 'Codex' };
const labels = {
  quota_exhausted: '上游额度不足',
  not_sent: '已确认未发出',
  running: '运行中',
  completed: '已完成',
  unavailable: '执行器未就绪',
  uncertain: '投递状态不确定',
  awaiting_connection: '等待连接',
  stopped_uncertain: '已停止等待，外部投递状态不确定',
};
const deliveryReasons = {
  no_editor: '新标签页没有可用输入框，请检查豆包登录状态。',
  tab_unready: '豆包新标签页未就绪，请检查 Chrome 中的页面与扩展。',
  send_unconfirmed: '未确认输入内容或发送按钮，请检查新开的豆包窗口。',
  fill_failed: '豆包输入框未接受内容，请检查新开的窗口。',
  existing_content: '新会话已有草稿或消息，已保留原内容。',
};
const executors = {
  deepseek: 'DeepSeek Harness',
  minimax: 'Claude Code · MiniMax 套餐',
  doubao: 'Chrome · 豆包网页',
  codex: 'Codex Agent · ChatGPT 订阅',
};
const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
export function initBossModes({
  state,
  api,
  toast,
  selectProject,
  selectChat,
  loadChats,
  loadProjects,
  refreshModels,
  isMobile,
  openPrivateProject,
}) {
  const $ = (s) => document.querySelector(s);
  const mode = $('#boss-mode'),
    options = $('#compare-options'),
    board = $('#compare-board');
  let savingMode = false;
  let activeChat = null,
    stream,
    generation = 0,
    lastRequest = 0,
    pending;
  const selectedTargets = new Map();
  const retryIds = new Map(),
    materialDrafts = new Map();
  function button(label, click) {
    const b = el('button', label);
    b.type = 'button';
    b.className = 'secondary';
    b.onclick = async () => {
      b.disabled = true;
      try {
        await click();
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  async function refresh() {
    const chat = activeChat,
      epoch = generation,
      request = ++lastRequest;
    const { batches } = await api('/api/chats/' + chat + '/comparisons');
    if (epoch !== generation || request !== lastRequest) return;
    const content = document.createDocumentFragment();
    for (const batch of batches) {
      const section = el('section', '');
      section.append(el('h3', batch.question));
      if (batch.paths.length) section.append(el('p', batch.paths.join(' · ')));
      if (batch.attempts.some((a) => a.status === 'running'))
        section.append(
          button('停止本批次', () =>
            api('/api/chats/' + chat + '/comparisons/' + batch.id + '/stop', { method: 'POST', body: {} }),
          ),
        );
      const cards = el('div', '');
      cards.className = 'compare-cards';
      const tabs = el('select', '');
      tabs.className = 'compare-tabs';
      tabs.setAttribute('aria-label', '查看提供方');
      const providers = [...new Set(batch.attempts.map((a) => a.target))];
      for (const target of providers) {
        const last = batch.attempts.filter((attempt) => attempt.target === target).at(-1);
        tabs.add(new Option(names[target] + ' · ' + labels[last.status], target));
      }
      const firstAnswer = batch.attempts.filter((attempt) => attempt.status === 'completed')
        .sort((a, b) => a.finished - b.finished)[0];
      tabs.value = selectedTargets.get(batch.id) || firstAnswer?.target || providers[0];
      const select = () => {
        for (const card of cards.children)
          card.classList.toggle('mobile-selected', card.dataset.target === tabs.value);
      };
      tabs.onchange = () => {
        selectedTargets.set(batch.id, tabs.value);
        select();
      };
      for (const target of providers) {
        const card = el('article', '');
        card.dataset.target = target;
        card.append(el('h4', names[target]));
        card.append(el('small', executors[target]));
        const attempts = batch.attempts.filter((a) => a.target === target);
        for (const [index, a] of attempts.entries()) {
          card.append(
            el(
              'p',
              `第 ${index + 1} 次 · ${labels[a.status]} · ${a.requested || '网页未披露'}${a.finished ? ' · ' + ((a.finished - a.started) / 1000).toFixed(1) + ' 秒' : ''}`,
            ),
          );
          if (Object.hasOwn(deliveryReasons, a.reason)) {
            card.append(el('small', deliveryReasons[a.reason]));
          }
          if (a.actual) card.append(el('small', '上游报告模型 ' + a.actual));
          if (a.answer) card.append(el('pre', a.answer));
          if (a.source) {
            const source = el('a', '打开豆包原会话');
            source.href = a.source;
            source.target = '_blank';
            source.rel = 'noreferrer';
            card.append(source);
          }
        }
        const last = attempts.at(-1);
        if (!['running', 'completed'].includes(last.status))
          card.append(
            button('单独补跑', async () => {
              if (!retryIds.has(last.id)) retryIds.set(last.id, crypto.randomUUID());
              await api('/api/chats/' + chat + '/comparisons/' + batch.id + '/retry', {
                method: 'POST',
                body: { target, id: retryIds.get(last.id) },
              });
              await refresh();
            }),
          );
        cards.append(card);
      }
      select();
      section.append(tabs, cards);
      content.append(section);
    }
    board.replaceChildren(content);
  }
  let routingChat = null,
    routeTimer,
    routeVersion = 0;
  function watchRouting(chatId) {
    if (routingChat === chatId) return;
    routingChat = chatId;
    const version = ++routeVersion;
    clearTimeout(routeTimer);
    const panel = $('#route-board'),
      list = panel.querySelector('ol'),
      latest = panel.querySelector('#route-latest');
    panel.hidden = !chatId;
    latest.textContent = chatId ? '等待路由记录' : '';
    list.replaceChildren();
    if (!chatId) return;
    const refresh = async () => {
      try {
        const { steps } = await api('/api/chats/' + chatId + '/routing');
        if (version !== routeVersion) return;
        let step = 0,
          run = null;
        list.replaceChildren(
          ...steps.map((row) => {
            if (row.run !== run) {
              run = row.run;
              step = 0;
            }
            const kind = row.kind === 'classification';
            const prefix = kind
              ? '第 ' + ++step + ' 步 · Luna ' + (row.digit ?? '降级') + ' → ' + row.model
              : (row.failed ? '请求失败 ' : '执行 ') + row.model;
            const reason = { timeout: '超时', invalid_output: '格式错误', classifier_error: '分类失败' }[
              row.fallback
            ];
            return el(
              'li',
              prefix +
                ' · ' +
                (row.ms / 1000).toFixed(2) +
                ' 秒' +
                (reason ? ' · ' + reason : '') +
                (!kind ? ' · 上游模型 ' + (row.actual || '未披露') : '') +
                ' · ' +
                (row.usage?.total_tokens ?? '未知') +
                ' tokens',
            );
          }),
        );
        const last = steps.at(-1);
        if (last) {
          const status = last.kind === 'classification' ? '已选定' : last.failed ? '请求失败' : '已返回';
          const summary = '第 ' + step + ' 步 · ' + last.model + ' · ' + status;
          if (latest.textContent !== summary) latest.textContent = summary;
        }
      } catch (error) {
        if (version === routeVersion) {
          latest.textContent = '轨迹暂不可用';
          list.replaceChildren(el('li', error.message));
        }
      }
      if (version === routeVersion) routeTimer = setTimeout(refresh, 1800);
    };
    refresh();
  }
  function update() {
    const boss = state.me?.role === 'admin',
      chat = state.selectedChat,
      local = state.selectedProject?.projectType === 'local_private';
    mode.parentElement.hidden = !boss;
    const mobile = isMobile();
    mode.value = local ? 'privacy' : chat || mobile ? chat?.workbenchMode || 'default' : '';
    mode.disabled = savingMode || (mobile && local);
    mode.querySelector('[value=""]').hidden = mobile;
    const runtime = state.codexCapacity?.runtimes?.qwen;
    const privateState = { disabled: '引擎未启用', unavailable: '引擎不可用', starting: '连接中', ready: runtime?.model };
    mode.querySelector('[value=privacy]').textContent = '隐私 · ' + (privateState[runtime?.state] || '本机推理');
    mode.querySelector('[value=compare]').disabled = local || (mobile && !chat) || !state.bossModes?.compare || !state.me?.networkAccess || !!chat?.taskId || (!!chat && (chat.purpose !== 'normal' || state.selectedProject?.accessKind !== 'owner'));
    mode.querySelector('[value=auto]').disabled = local || (mobile && !chat) || !state.bossModes?.auto || !state.me?.networkAccess || !!chat?.taskId || (!!chat && (chat.purpose !== 'normal' || state.selectedProject?.accessKind !== 'owner'));
    const auto = boss && !local && chat?.workbenchMode === 'auto';
    mode.querySelector('[value=auto]').textContent = state.bossModes?.auto
      ? 'Auto · 智能路由（实验）'
      : 'Auto · 智能路由（未就绪）';
    watchRouting(auto ? chat.id : null);
    document.body.classList.toggle(
      'managed-model',
      Boolean(boss && !local && ['auto', 'compare'].includes(chat?.workbenchMode)),
    );
    const compare = boss && !local && chat?.workbenchMode === 'compare';
    board.hidden = options.hidden = !compare;
    $('#message-list').classList.toggle('hidden', Boolean(compare));
    const id = compare ? chat.id : null;
    if (id === activeChat) return;
    if (activeChat)
      materialDrafts.set(activeChat, {
        paths: $('#compare-paths').value,
        providers: [...options.querySelectorAll('input:checked')].map((input) => input.value),
      });
    generation++;
    stream?.close();
    stream = null;
    activeChat = id;
    pending = null;
    retryIds.clear();
    selectedTargets.clear();
    board.replaceChildren();
    const draft = materialDrafts.get(id);
    $('#compare-paths').value = draft?.paths || '';
    options.querySelectorAll('input').forEach((input) => {
      input.checked = draft ? draft.providers.includes(input.value) : true;
    });
    if (id) {
      stream = new EventSource('/api/chats/' + id + '/comparisons/events');
      stream.addEventListener('changed', () =>
        refresh().catch((error) => {
          if (activeChat === id) toast(error.message, 'error');
        }),
      );
    }
  }
  mode.onchange = async () => {
    const selected = mode.value,
      chat = state.selectedChat;
    update();
    try {
      if (isMobile()) {
        if (state.selectedProject?.projectType === 'local_private') return;
        if (selected === 'privacy') return openPrivateProject();
        if (!chat) return;
      }
      if (
        !chat || selected === 'privacy' ||
        (state.selectedProject?.projectType === 'local_private' && selected === 'default')
      ) {
        const wantPrivate = selected === 'privacy',
          picker = $('#mode-project');
        picker.replaceChildren(
          ...state.projects
            .filter((p) => !p.archived && (p.projectType === 'local_private') === wantPrivate && p.accessKind === 'owner')
            .map((p) => new Option(p.name, p.id)),
        );
        picker.add(new Option('新建项目…', 'new'));
        if ([...picker.options].some(option => option.value === state.selectedProject?.id)) picker.value = state.selectedProject.id;
        const titles = { default: 'Default 对话', auto: 'Auto 智能路由', compare: '并发对比', privacy: '隐私对话' };
        $('#mode-project-title').textContent = titles[selected] + ' · 选择项目';
        $('#mode-project-dialog').dataset.mode = selected;
        $('#mode-project-dialog').dataset.type = wantPrivate ? 'local_private' : 'standard';
        $('#mode-project-dialog').showModal();
        return;
      }
      savingMode = mode.disabled = true;
      const data = await api('/api/chats/' + chat.id, { method: 'PATCH', body: { workbenchMode: selected } });
      const cached = state.chats.find((c) => c.id === chat.id);
      if (cached) Object.assign(cached, data.chat);
      if (state.selectedChat?.id === chat.id) {
        Object.assign(state.selectedChat, data.chat);
        refreshModels();
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      savingMode = false;
      update();
    }
  };
  $('#mode-project-open').onclick = async () => {
    const dialog = $('#mode-project-dialog'),
      id = $('#mode-project').value,
      type = dialog.dataset.type, wanted = dialog.dataset.mode;
    dialog.close();
    try {
      let project = state.projects.find((p) => p.id === id);
      if (id === 'new') {
        project = (
          await api('/api/projects', {
            method: 'POST',
            body: {
              name: (type === 'local_private' ? '隐私项目 ' : '普通项目 ') + new Date().toLocaleString(),
              projectType: type,
            },
          })
        ).project;
        await loadProjects();
      }
      if (!project || !(await selectProject(project))) return;
      let chat = state.chats.find(c => c.purpose === 'normal' && !c.taskId &&
        (wanted === 'privacy' || (c.workbenchMode || 'default') === wanted));
      if (!chat) {
        chat = (await api('/api/projects/' + project.id + '/chats', {method:'POST',body:{title:'新对话'}})).chat;
        if (wanted === 'auto' || wanted === 'compare') {
          chat = (await api('/api/chats/' + chat.id, {method:'PATCH',body:{workbenchMode:wanted}})).chat;
        }
      }
      if (state.selectedProject?.id === project.id) {
        await loadChats();
        await selectChat(chat);
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  };
  async function send() {
    const chat = activeChat;
    if (!chat) return;
    const input = $('#prompt-input'),
      question = input.value;
    const providers = [...options.querySelectorAll('input:checked')].map((x) => x.value);
    const paths = $('#compare-paths')
      .value.split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    const signature = JSON.stringify([chat, question, providers, paths]);
    const fingerprint = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signature))),
      (byte) => byte.toString(16).padStart(2, '0'),
    ).join('');
    const key = 'comparison:' + state.me.id + ':' + chat;
    try {
      pending = JSON.parse(sessionStorage.getItem(key));
    } catch {
      pending = null;
    }
    if (pending?.signature !== fingerprint) pending = { signature: fingerprint, id: crypto.randomUUID() };
    sessionStorage.setItem(key, JSON.stringify(pending));
    await api('/api/chats/' + chat + '/comparisons', {
      method: 'POST',
      body: { id: pending.id, question, providers, paths },
    });
    sessionStorage.removeItem(key);
    if (chat === activeChat) {
      if (input.value === question) {
        input.value = '';
        state.drafts.delete(chat);
      }
      pending = null;
      await refresh();
    }
  }
  return { update, send };
}
