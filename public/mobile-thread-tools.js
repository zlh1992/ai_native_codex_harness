// Mounted only while the boss phone workbench is active.
function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function action(text, run, className = 'phone-row') {
  const el = node('button', text);
  el.type = 'button';
  el.className = className;
  el.addEventListener('click', run);
  return el;
}

// A deletion refers to the old file; an addition or context line to the new one.
// Preserve quoted Git paths verbatim for display, including non-ASCII octal escapes.
export function reviewFiles(diff) {
  const files = [];
  let file, hunk = false, oldLine, newLine, oldLeft, newLeft;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = { title: line.slice(11), lines: [], oldPath: '', newPath: '' };
      files.push(file);
      hunk = false;
      continue;
    }
    if (!file) { file = { title: '本轮改动', lines: [], oldPath: '', newPath: '' }; files.push(file); }
    if (!hunk && line.startsWith('--- ')) {
      if (file.oldPath || file.newPath) {
        file = { title: '本轮改动', lines: [], oldPath: '', newPath: '' };
        files.push(file);
      }
      file.oldPath = line.slice(4).split('\t')[0].replace(/^a\//, '');
      if (file.oldPath !== '/dev/null') file.title = file.oldPath;
    } else if (!hunk && line.startsWith('+++ ')) {
      file.newPath = line.slice(4).split('\t')[0].replace(/^b\//, '');
      if (file.newPath !== '/dev/null') file.title = file.newPath;
    }
    const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (range) {
      oldLine = Number(range[1]); oldLeft = Number(range[2] ?? 1);
      newLine = Number(range[3]); newLeft = Number(range[4] ?? 1);
      hunk = true;
    }
    let ref = '';
    if (hunk && /^[+ -]/.test(line)) {
      const deleted = line[0] === '-';
      const path = deleted ? file.oldPath : file.newPath;
      if (path && path !== '/dev/null') ref = path + ':' + (deleted ? oldLine + '（修改前）' : newLine);
      if (line[0] !== '+') { oldLine++; oldLeft--; }
      if (!deleted) { newLine++; newLeft--; }
      if (oldLeft <= 0 && newLeft <= 0) hunk = false;
    }
    file.lines.push({ text: line, ref });
  }
  return files;
}

export function mountThreadTools({ state, api }) {
  const $ = selector => document.querySelector(selector);
  const dialog = node('dialog');
  dialog.id = 'phone-tools';
  dialog.setAttribute('aria-labelledby', 'phone-tools-heading');
  dialog.innerHTML = `
    <header><button type="button" data-back aria-label="返回聊天">‹</button><h2 id="phone-tools-heading">对话工具</h2></header>
    <nav aria-label="对话工具"><button type="button" data-tab="files">文件</button><button type="button" data-tab="review">本轮改动</button><button type="button" data-tab="find">查找消息</button></nav>
    <section class="phone-tools-content"></section>`;
  document.body.append(dialog);
  const content = dialog.querySelector('section');
  const heading = dialog.querySelector('h2');
  let version = 0, owner, busy = false, tab;
  function scope() {
    return [state.me?.id, state.selectedProject?.id, state.selectedChat?.id].join('/');
  }
  function reset() {
    version++;
    owner = null;
    content.replaceChildren();
    if (dialog.open) dialog.close();
  }
  function valid(v) { return dialog.open && v === version && owner === scope(); }
  function note(text) { content.replaceChildren(node('p', text)); }
  function putDraft(value, path = '') {
    if (!valid(version)) return;
    const prompt = $('#prompt-input');
    if (prompt.disabled) return note('当前对话暂时无法输入。');
    const compare = path && state.selectedChat?.workbenchMode === 'compare' && $('#compare-paths');
    const target = compare || prompt;
    if (compare && /[\r\n]/.test(path)) return note('材料路径包含换行，无法加入并发对比。');
    const next = [target.value, compare ? path : value].filter(Boolean).join('\n');
    if (target.maxLength > 0 && next.length > target.maxLength) return note('草稿已接近长度上限，请缩短后重试。');
    target.value = next;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    reset(); prompt.focus();
  }
  const insertPath = path => putDraft('项目文件：' + JSON.stringify(path), path);
  function filterList(label, items, describe, select) {
    const search = node('input');
    search.type = 'search'; search.placeholder = label; search.setAttribute('aria-label', label);
    const list = node('div');
    function update() {
      const q = search.value.trim().toLocaleLowerCase();
      const rows = items.filter(item => describe(item).toLocaleLowerCase().includes(q));
      list.replaceChildren(...rows.map(item => action(describe(item), () => select(item))));
      if (!rows.length) list.append(node('p', '没有匹配项'));
    }
    search.addEventListener('input', update);
    content.replaceChildren(search, list); update();
  }
  const url = (kind, path) => '/api/projects/' + encodeURIComponent(state.selectedProject.id) + '/' + kind +
    (path === undefined ? '' : '?path=' + encodeURIComponent(path));
  function backRow(label) { return action('‹ ' + label, () => show(tab), 'phone-link'); }
  async function preview(path) {
    const v = ++version;
    const area = node('div');
    const add = action('引用到当前输入', () => insertPath(path), 'phone-primary');
    add.disabled = $('#prompt-input').disabled;
    content.replaceChildren(backRow('文件列表'), node('h3', path), area, add);
    if (/\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(path)) {
      const img = node('img'); img.alt = path; img.src = url('raw', path); area.append(img);
      img.onerror = () => { if (valid(v)) area.replaceChildren(node('p', '图片预览不可用。')); };
    } else if (/\.pdf$/i.test(path)) {
      const link = node('a','打开 PDF'); link.href = url('raw', path); link.target = '_blank'; link.rel = 'noopener'; area.append(link);
    } else {
      area.append(node('p','正在读取…'));
      try {
        const data = await api(url('file', path));
        if (valid(v)) area.replaceChildren(node('pre', data.content));
      } catch (err) {
        if (valid(v)) area.replaceChildren(node('p', err.code === 'BINARY_FILE' ? '此格式支持引用，暂无文本预览。' : err.message));
      }
    }
  }
  function chooseUpload() {
    if (!state.selectedProject || $('#prompt-input').disabled) return note('请先打开可以输入的对话。');
    const v = version;
    const chooser = node('input'); chooser.type = 'file';
    chooser.setAttribute('aria-label','选择设备文件');
    const project = state.selectedProject.name;
    const info = node('p', '文件将保存到项目「' + project + '」，随后可在草稿中引用。');
    const confirm = action('上传并引用', async () => {
      const file = chooser.files?.[0];
      if (!file || busy || !valid(v)) return;
      const path = file.name;
      if (!path || /[/\\\r\n]/.test(path)) { info.textContent = '文件名不支持，请重命名后再选。'; return; }
      busy = confirm.disabled = true;
      chooser.disabled = true;
      info.textContent = '正在上传到「' + project + '」…';
      try {
        await api(url('file', path) + '&overwrite=0', { method:'PUT', headers:{'content-type':'application/octet-stream'}, body:file });
        if (valid(v)) insertPath(path);
      } catch (err) {
        if (valid(v)) info.textContent = err.message;
      } finally { busy = false; chooser.disabled = false; confirm.disabled = !chooser.files?.length; }
    }, 'phone-primary');
    confirm.disabled = true;
    chooser.onchange = () => { confirm.disabled = !chooser.files?.length; };
    content.replaceChildren(node('h3','从设备上传'), info, chooser, confirm);
  }
  async function files(v) {
    if (!state.selectedProject) return note('请先选择项目。');
    note('正在读取项目文件…');
    try {
      const data = await api(url('tree'));
      if (!valid(v)) return;
      filterList('按文件名或路径筛选', data.entries.filter(x => x.type === 'file'), x => x.path, x => preview(x.path));
      const upload = action('从设备上传文件或图片', () => show('upload'), 'phone-link');
      upload.disabled = $('#prompt-input').disabled;
      content.prepend(upload);
    } catch (err) { if (valid(v)) note(err.message); }
  }
  function review() {
    const diff = $('#diff-panel pre').textContent;
    if (!diff.trim()) return note('当前对话没有可审阅的本轮改动。');
    const entries = reviewFiles(diff);
    filterList('筛选变更文件', entries, file => file.title, file => {
      const lines = node('div'); lines.className = 'phone-diff';
      for (const line of file.lines) {
        const row = line.ref ? action(line.text, () => {
          const comment = node('textarea'); comment.rows = 3; comment.placeholder = '写下这行的修改意见'; comment.setAttribute('aria-label',comment.placeholder);
          const include = action('加入当前草稿', () => putDraft([line.ref, line.text, comment.value.trim()].filter(Boolean).join('\n')), 'phone-primary');
          include.disabled = $('#prompt-input').disabled;
          content.replaceChildren(backRow('变更文件'), node('h3',line.ref), node('pre',line.text), comment, include);
        }, 'phone-diff-line') : node('div',line.text);
        if (line.ref) row.dataset.kind = line.text[0] === '+' ? 'add' : line.text[0] === '-' ? 'remove' : 'context';
        lines.append(row);
      }
      content.replaceChildren(backRow('变更文件'),node('h3',file.title),lines);
    });
  }
  function messages() {
    const entries = [...document.querySelectorAll('#message-list .message-body')];
    if (!entries.length || $('#message-list').classList.contains('hidden')) return note('当前时间线没有可查找的消息。');
    filterList('搜索当前对话内容', entries, el => el.textContent, el => {
      const quote = node('textarea');
      quote.value = el.innerText; quote.rows = 5; quote.setAttribute('aria-label', '要引用的消息片段');
      const locate = action('回到消息位置', () => {
        reset(); el.scrollIntoView({block:'center'});
      }, 'phone-link');
      const include = action('引用到草稿', () => {
        if (quote.value.trim()) putDraft(quote.value.trim().split('\n').map(line => '> ' + line).join('\n') + '\n');
      }, 'phone-primary');
      include.disabled = $('#prompt-input').disabled;
      content.replaceChildren(backRow('查找消息'), node('h3','引用消息片段'), quote, locate, include);
    });
  }
  function show(next) {
    if (!dialog.open) { owner = scope(); dialog.showModal(); }
    const v = ++version; tab = next;
    dialog.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.tab === (next === 'upload' ? 'files' : next))));
    heading.textContent = state.selectedChat?.title || state.selectedProject?.name || '对话工具';
    content.scrollTop = 0;
    if (next === 'files') void files(v);
    if (next === 'upload') chooseUpload();
    if (next === 'review') review();
    if (next === 'find') messages();
  }
  dialog.querySelector('[data-back]').onclick = reset;
  dialog.querySelectorAll('[data-tab]').forEach(button => { button.onclick = () => show(button.dataset.tab); });
  dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
  const open = action('文件', () => show('files'), 'phone-open-tools');
  open.id = 'phone-open-tools'; open.setAttribute('aria-label','文件、改动与消息搜索');
  $('#mobile-settings').before(open);
  const add = action('＋', () => show('files'), 'phone-add');
  add.setAttribute('aria-label','添加项目材料'); $('.prompt-row').prepend(add);
  const filter = node('input');
  filter.type = 'search'; filter.className = 'phone-nav-search'; filter.placeholder = '筛选项目或当前项目的对话'; filter.setAttribute('aria-label',filter.placeholder);
  $('.mobile-nav-heading').after(filter);
  const empty = node('p', '没有匹配的项目或对话');
  empty.className = 'phone-nav-empty';
  empty.setAttribute('role', 'status');
  empty.hidden = true;
  filter.after(empty);
  function filterNav() {
    const q = filter.value.trim().toLocaleLowerCase();
    const match = el => el.textContent.toLocaleLowerCase().includes(q);
    for (const section of document.querySelectorAll('#mobile-project-tree section')) {
      const projectMatches = match(section.querySelector('.mobile-project-row'));
      let any = false;
      for (const row of section.querySelectorAll('.mobile-thread')) {
        const visible = projectMatches || match(row);
        row.toggleAttribute('data-phone-filtered',!visible); any ||= visible;
      }
      section.toggleAttribute('data-phone-filtered',!projectMatches && !any);
    }
    for (const row of document.querySelectorAll('#mobile-list-slot .project-item,#mobile-list-slot .chat-row')) {
      row.toggleAttribute('data-phone-filtered',!match(row));
      if (row.nextElementSibling?.matches('[data-archive]')) row.nextElementSibling.toggleAttribute('data-phone-filtered',!match(row));
    }
    empty.hidden = !q || Boolean($('#mobile-nav').querySelector(
      '#mobile-project-tree section:not([data-phone-filtered]), #mobile-list-slot :is(.project-item,.chat-row):not([data-phone-filtered])'
    ));
  }
  filter.oninput = filterNav;
  const observer = new MutationObserver(filterNav);
  observer.observe($('#mobile-nav'), { childList:true, subtree:true });
  return {
    sync() { if (dialog.open && owner !== scope()) reset(); },
    destroy() {
      observer.disconnect(); reset(); dialog.remove(); open.remove(); add.remove(); filter.remove(); empty.remove();
      $('#mobile-nav').querySelectorAll('[data-phone-filtered]').forEach(el => el.removeAttribute('data-phone-filtered'));
    },
  };
}
