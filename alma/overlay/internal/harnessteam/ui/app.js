const $ = id => document.getElementById(id);
const auth = typeof BroadcastChannel === 'function' ? new BroadcastChannel('portal-auth') : null;
const narrow = matchMedia('(max-width: 760px)');
const loginButton = $('login-form').querySelector('button');
const createButton = $('create-form').querySelector('button[type=submit]');
let session, project, thread, socket, creating, sending, pending;
let requests = new AbortController();
let resume = null;

function drawer(open) {
  const visible = narrow.matches && open;
  $('workbench').classList.toggle('open', visible);
  $('toggle-nav').setAttribute('aria-expanded', String(visible));
  $('chat').inert = visible;
}

function clearThread() {
  if (socket) {
    const old = socket;
    socket = null;
    old.close();
  }
  thread = pending = null;
  sending = false;
  $('create').close();
  $('create-form').reset();
  $('messages').replaceChildren();
  $('prompt-input').value = '';
  $('messages').hidden = $('composer').hidden = true;
  $('thread-title').textContent = '';
  $('status').textContent = '';
  $('notice').textContent = '';
}

// A new selection invalidates even a response that finished before abort().
function invalidate() {
  requests.abort();
  requests = new AbortController();
  clearThread();
}

function lock(message, guest = false, retry = false) {
  invalidate();
  session = project = null;
  drawer(false);
  $('workbench').hidden = true;
  $('gate').hidden = false;
  for (const id of ['avatar', 'identity', 'project-name', 'project-list', 'thread-list']) $(id).replaceChildren();
  $('login-form').reset();
  $('login-form').hidden = !guest;
  loginButton.disabled = !guest;
  $('gate-status').textContent = message;
  $('retry').hidden = !retry;
}

function interrupted() {
  const warning = sending ? '发送结果未确认，请重新连接后核对对话记录。' : '连接已中断，请重新连接。';
  lock(warning, false, true);
}

async function request(path, body) {
  const { signal } = requests;
  try {
    const headers = { Accept: 'application/json' };
    if (body) {
      headers['Content-Type'] = 'application/json';
      if (session) headers['X-CSRF-Token'] = session.csrfToken;
    }
    const response = await fetch(path, {
      signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
    });
    const data = response.status === 204 ? null : await response.json();
    signal.throwIfAborted();
    if (response.ok) return data;
    if (response.status === 401 && path !== '/api/login') {
      lock(session ? '登录已过期，请重新登录。' : '', true);
    } else if (response.status === 403 || response.status === 404) {
      lock('访问权限已变化，请重新连接。', false, true);
    } else if (response.status >= 500) {
      interrupted();
    }
    signal.throwIfAborted();
    throw new Error(data?.error?.message || '操作未完成，请重试。');
  } catch (error) {
    if (!signal.aborted && (error instanceof TypeError || error instanceof SyntaxError)) interrupted();
    signal.throwIfAborted();
    throw error;
  }
}

function perform(action, target = 'notice') {
  action().catch(error => {
    if (error.name !== 'AbortError') $(target).textContent = error.message;
  });
}

function remember() {
  resume = session && { user: session.user.id, project: project?.id, thread: thread?.id };
  // Keep an unsent draft only in this tab while the same session is rechecked.
  if (resume && thread && !sending && $('prompt-input').value) {
    resume.draft = { text: $('prompt-input').value, pending, csrf: session.csrfToken };
  }
}

// With no selected thread there is no subscription to signal revocation.
// Revalidate identity and the visible workspace list without reloading a draft.
let checking = false;
async function checkIdle() {
  if (checking || !session || socket || document.hidden || $('workbench').hidden) return;
  checking = true;
  const { signal } = requests;
  try {
    const identity = await request('/api/me');
    if (signal.aborted) return;
    if (identity.csrfToken !== session.csrfToken || identity.user.id !== session.user.id) {
      return lock('账号已切换，请重新连接。', false, true);
    }
    const rows = await request('/api/workspaces');
    if (signal.aborted) return;
    if (project && !rows.some(row => row.id === project.id)) {
      return lock('项目权限已变化，请重新连接。', false, true);
    }
    list('project-list', rows, 'name', chooseProject);
    select('project-list', project?.id);
    if (!project && rows.length && !$('create').open) await chooseProject(rows[0]);
  } finally {
    checking = false;
  }
}

async function connect(restore = null) {
  lock('正在验证登录状态…');
  session = await request('/api/me');
  const { user } = session;
  const admin = user.role === 'admin';
  const name = user.displayName || user.username;
  $('identity').textContent = name;
  $('avatar').textContent = [...name][0];
  $('admin').hidden = !admin;
  $('portal').href = admin ? '/boss/workbench' : '/employee';
  $('login-note').hidden = admin;
  const rows = await request('/api/workspaces');
  const previous = restore?.user === user.id ? restore : null;
  list('project-list', rows, 'name', chooseProject);
  $('gate').hidden = true;
  $('workbench').hidden = false;
  await chooseProject(rows.find(p => p.id === previous?.project) || rows.find(p => !p.archived) || rows[0], previous?.thread);
  const draft = previous?.draft;
  if (draft && session?.csrfToken === draft.csrf && project?.id === previous.project &&
      thread?.id === previous.thread && !$('composer').hidden && !$('prompt-input').value) {
    $('prompt-input').value = draft.text;
    pending = draft.pending;
    updateSend();
  }
}

function list(id, rows, field, choose) {
  const fragment = document.createDocumentFragment();
  for (const row of rows) {
    const button = document.createElement('button');
    button.dataset.id = row.id;
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(icon.namespaceURI, 'use');
    use.setAttribute('href', field === 'name' ? '#folder' : '#chat');
    icon.append(use);
    const text = document.createElement('span');
    text.textContent = row[field];
    button.title = row[field];
    button.append(icon, text);
    if (row.archived || row.accessKind === 'shared') {
      const tag = document.createElement('em');
      tag.textContent = row.archived ? '已归档' : '共享';
      button.append(tag);
    }
    button.onclick = () => perform(() => choose(row));
    fragment.append(button);
  }
  if (!rows.length) {
    const hint = document.createElement('small');
    hint.textContent = field === 'name' ? '暂无项目' : '暂无对话';
    fragment.append(hint);
  }
  $(id).replaceChildren(fragment);
}

function select(id, key) {
  for (const button of $(id).querySelectorAll('button')) {
    button.setAttribute('aria-current', String(button.dataset.id === key));
  }
}

async function chooseProject(row, previous) {
  if (thread && !previous && project?.id === row?.id) return;
  invalidate();
  project = row;
  $('new-thread').disabled = !project;
  $('thread-list').replaceChildren();
  $('project-name').textContent = project?.name || '';
  $('thread-title').textContent = '工作台';
  $('empty').hidden = true;
  select('project-list', project?.id);
  const rows = project ? await request('/api/threads?workspaceId=' + encodeURIComponent(project.id)) : [];
  list('thread-list', rows, 'title', chooseThread);
  if (rows.length) return chooseThread(rows.find(t => t.id === previous) || rows[0]);
  $('empty-title').textContent = project ? '开始项目中的第一段对话' : '创建你的第一个项目';
  $('start').textContent = project ? '新建对话' : '新建项目';
  $('empty').hidden = false;
}

function render(detail) {
  const root = $('messages');
  const nearEnd = root.scrollHeight - root.scrollTop - root.clientHeight < 80;
  const fragment = document.createDocumentFragment();
  for (const { message, createdAt } of detail.messages) {
    const item = document.createElement('article');
    item.className = message.role;
    const caption = document.createElement('header');
    caption.textContent = { user: '我', assistant: '助手', system: '系统' }[message.role];
    if (createdAt) {
      const time = document.createElement('time');
      time.dateTime = createdAt;
      time.textContent = new Date(createdAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
      caption.append(time);
    }
    const p = document.createElement('p');
    p.textContent = message.parts.filter(part => part.type === 'text').map(part => part.text).join('\n');
    item.append(caption, p);
    fragment.append(item);
  }
  $('status').textContent = detail.isGenerating ? '正在回复' : '已连接';
  $('thread-title').textContent = detail.title;
  root.replaceChildren(fragment);
  root.hidden = $('composer').hidden = false;
  if (nearEnd) root.scrollTop = root.scrollHeight;
  updateSend();
}

async function chooseThread(row) {
  if (thread?.id === row.id) return drawer(false);
  invalidate();
  thread = row;
  drawer(false);
  $('empty').hidden = true;
  select('thread-list', thread.id);
  $('thread-title').textContent = thread.title;
  $('status').textContent = '正在连接';
  const url = new URL('/ws/threads', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('threadId', thread.id);
  const ws = socket = new WebSocket(url);
  const path = '/api/threads/' + encodeURIComponent(thread.id);
  let loading = false, again = false;
  async function refresh() {
    if (ws !== socket) return;
    if (loading) { again = true; return; }
    loading = true;
    try {
      do {
        again = false;
        const detail = await request(path);
        if (ws !== socket) return;
        if (detail.id !== thread.id || detail.workspaceId !== project.id) return interrupted();
        render(detail);
      } while (again);
    } catch {
      if (ws === socket) interrupted();
    } finally {
      loading = false;
    }
  }
  ws.onmessage = refresh;
  ws.onclose = () => { if (ws === socket) interrupted(); };
  await refresh();
}

function create(kind) {
  creating = kind;
  const label = kind === 'project' ? '项目' : '对话';
  $('create-title').textContent = '新建' + label;
  $('create-label').textContent = label + (kind === 'project' ? '名称' : '标题');
  $('create-error').textContent = '';
  $('create-name').maxLength = kind === 'project' ? 80 : 120;
  $('create-form').reset();
  createButton.disabled = false;
  $('create').showModal();
  $('create-name').focus();
}

$('create-form').onsubmit = event => {
  event.preventDefault();
  const name = $('create-name').value.trim();
  if (!name || createButton.disabled) return;
  createButton.disabled = true;
  perform(async () => {
    try {
      if (creating === 'project') {
        const data = await request('/api/projects', { name });
        await connect({ user: session.user.id, project: data.project.id });
      } else {
        const data = await request('/api/threads', { workspaceId: project.id, title: name });
        await chooseProject(project, data.id);
      }
    } finally {
      createButton.disabled = false;
    }
  }, 'create-error');
};

function updateSend() {
  $('send-button').disabled = sending || !thread || !$('prompt-input').value.trim();
}

$('composer').onsubmit = event => {
  event.preventDefault();
  const text = $('prompt-input').value.trim();
  if (!text || !thread || sending) return;
  const selected = thread;
  pending ??= crypto.randomUUID();
  sending = true;
  updateSend();
  $('notice').textContent = '';
  perform(async () => {
    try {
      await request('/api/threads/' + encodeURIComponent(selected.id) + '/send', { text, clientRequestId: pending });
      if (thread === selected) {
        if ($('prompt-input').value.trim() === text) $('prompt-input').value = '';
        pending = null;
        $('status').textContent = '已提交';
      }
    } finally {
      if (thread === selected) { sending = false; updateSend(); }
    }
  });
};
$('prompt-input').oninput = () => { pending = null; updateSend(); };
$('prompt-input').onkeydown = event => {
  if (event.key !== 'Enter' || event.isComposing || event.shiftKey || narrow.matches) return;
  event.preventDefault();
  $('composer').requestSubmit();
};

$('login-form').onsubmit = event => {
  event.preventDefault();
  if (loginButton.disabled) return;
  loginButton.disabled = true;
  const username = $('login-username').value.trim();
  const password = $('login-password').value;
  $('login-password').value = '';
  $('gate-status').textContent = '正在登录…';
  perform(async () => {
    try {
      await request('/api/login', { username, password });
      auth?.postMessage({ changed: true });
      await connect();
    } finally {
      loginButton.disabled = false;
    }
  }, 'gate-status');
};
$('logout-button').onclick = () => perform(async () => {
  await request('/api/logout', {});
  auth?.postMessage({ changed: true });
  lock('', true);
});
$('new-project').onclick = () => create('project');
$('new-thread').onclick = () => create('thread');
$('start').onclick = () => create(project ? 'thread' : 'project');
$('cancel').onclick = () => $('create').close();
$('retry').onclick = () => perform(() => connect(), 'gate-status');
$('toggle-nav').onclick = () => { drawer(true); $('new-project').focus(); };
$('scrim').onclick = () => drawer(false);
narrow.onchange = () => drawer(false);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('create').open) drawer(false);
});

// Never restore private markup from the back-forward cache. A resumed tab
// may now belong to another account or have lost its project authorization.
function pause() {
  if (session) remember();
  lock('正在验证登录状态…');
}
function wake() {
  if (document.hidden) return;
  const previous = resume;
  resume = null;
  perform(() => connect(previous), 'gate-status');
}
if (auth) auth.onmessage = () => { pause(); wake(); };
window.addEventListener('pagehide', pause);
window.addEventListener('pageshow', e => { if (e.persisted) wake(); });
window.addEventListener('offline', interrupted);
document.addEventListener('visibilitychange', () => document.hidden ? pause() : wake());
setInterval(() => perform(checkIdle), 5000);
wake();
