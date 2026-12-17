(() => {
  if (globalThis.__pageLensLoaded || !document.body) return;
  globalThis.__pageLensLoaded = true;

  const HOST_ID = 'page-lens-host';
  const WORDS_PER_MINUTE = 200;
  const HIGHLIGHTS = {
    headings: { outline: '2px solid #2563eb', find: () => [...document.querySelectorAll('h1, h2, h3')] },
    images: {
      outline: '3px solid #dc2626',
      find: () => [...document.querySelectorAll('img')].filter(hasNoAlt)
    }
  };

  const state = { collapsed: false, visible: true, highlights: { headings: false, images: false } };
  const marked = { headings: new Map(), images: new Map() };
  let ui = null;

  function hasNoAlt(img) {
    const alt = img.getAttribute('alt');
    return alt === null || alt.trim() === '';
  }

  function isExternal(anchor) {
    try {
      const url = new URL(anchor.href, location.href);
      return /^https?:$/.test(url.protocol) && url.hostname !== location.hostname;
    } catch {
      return false;
    }
  }

  function visibleText() {
    const host = document.getElementById(HOST_ID);
    const previous = host ? host.style.display : '';
    if (host) host.style.display = 'none';
    try {
      const body = document.body;
      return (body.innerText !== undefined ? body.innerText : body.textContent) || '';
    } finally {
      if (host) host.style.display = previous;
    }
  }

  function collectPageStats() {
    const words = visibleText().trim().split(/\s+/).filter(Boolean).length;
    const anchors = [...document.querySelectorAll('a[href]')];
    return {
      title: document.title,
      hostname: location.hostname,
      wordCount: words,
      readingTimeMin: Math.max(1, Math.ceil(words / WORDS_PER_MINUTE)),
      headingsCount: document.querySelectorAll('h1, h2, h3').length,
      linksCount: anchors.length,
      externalLinksCount: anchors.filter(isExternal).length,
      imagesWithoutAlt: [...document.querySelectorAll('img')].filter(hasNoAlt).length
    };
  }

  function clearHighlight(kind) {
    for (const [el, prev] of marked[kind]) {
      if (prev.value) el.style.setProperty('outline', prev.value, prev.priority);
      else el.style.removeProperty('outline');
    }
    marked[kind].clear();
  }

  function applyHighlight(kind) {
    const { outline, find } = HIGHLIGHTS[kind];
    for (const el of find()) {
      if (!marked[kind].has(el)) {
        marked[kind].set(el, { value: el.style.getPropertyValue('outline'), priority: el.style.getPropertyPriority('outline') });
      }
      el.style.setProperty('outline', outline, 'important');
    }
  }

  function setHighlight(kind, enabled) {
    if (!HIGHLIGHTS[kind]) return false;
    clearHighlight(kind);
    state.highlights[kind] = Boolean(enabled);
    if (enabled) applyHighlight(kind);
    syncUi();
    return true;
  }

  function setVisible(visible) {
    state.visible = Boolean(visible);
    const host = document.getElementById(HOST_ID);
    if (host) host.style.display = state.visible ? '' : 'none';
  }

  function send(type, payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type, payload }, (response) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(response || { ok: false, error: 'Нет ответа' });
        });
      } catch (err) {
        resolve({ ok: false, error: 'Нет связи с расширением, обновите страницу' });
      }
    });
  }

  function el(tag, props = {}, text) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const STYLE = `
    :host {
      all: initial;
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.4;
      color: #1f1f1f;
    }
    * { box-sizing: border-box; }
    .panel { width: 280px; background: #ffffff; color: #1f1f1f; border: 1px solid #1f1f1f; border-radius: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18); padding: 12px; }
    .panel.collapsed { width: auto; padding: 6px 10px; }
    .panel.collapsed .body { display: none; }
    .header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title { font-weight: 700; font-size: 14px; margin: 0; }
    .page-title { margin: 6px 0 8px; color: #555555; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    dl { margin: 0 0 8px; display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; }
    dt { color: #555555; }
    dd { margin: 0; font-weight: 600; text-align: right; }
    label.toggle { display: flex; align-items: center; gap: 6px; margin: 4px 0; cursor: pointer; }
    h3 { font-size: 13px; margin: 10px 0 4px; }
    textarea { width: 100%; min-height: 64px; resize: vertical; font: inherit; color: #1f1f1f; background: #ffffff; border: 1px solid #999999; border-radius: 4px; padding: 4px; }
    button { cursor: pointer; font: inherit; color: #1f1f1f; background: #f3f3f3; border: 1px solid #999999; border-radius: 6px; padding: 3px 10px; }
    button:hover { background: #e4e4e4; }
    .row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
    .status { color: #1b5e20; min-height: 1.4em; }
    .status.error { color: #b00020; }
  `;

  function mountWidget() {
    if (document.getElementById(HOST_ID)) return;
    const host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(el('style', { textContent: STYLE }));

    const panel = el('div', { className: 'panel' });
    const collapseBtn = el('button', { type: 'button', id: 'collapse' }, 'Свернуть');
    collapseBtn.setAttribute('aria-expanded', 'true');
    const header = el('div', { className: 'header' });
    header.append(el('p', { className: 'title' }, 'Page Lens'), collapseBtn);

    const body = el('div', { className: 'body' });
    const pageTitle = el('p', { className: 'page-title' });
    const stats = el('dl');
    const statDefs = [
      ['words', 'Слов'],
      ['reading', 'Время чтения'],
      ['headings', 'Заголовки H1-H3'],
      ['external', 'Внешние ссылки'],
      ['noalt', 'Картинки без alt']
    ];
    const statValues = {};
    for (const [key, label] of statDefs) {
      statValues[key] = el('dd');
      stats.append(el('dt', {}, label), statValues[key]);
    }
    const refreshBtn = el('button', { type: 'button', id: 'refresh' }, 'Обновить');

    const headingsToggle = el('input', { type: 'checkbox', id: 'hl-headings' });
    const imagesToggle = el('input', { type: 'checkbox', id: 'hl-images' });
    const headingsLabel = el('label', { className: 'toggle' });
    headingsLabel.append(headingsToggle, document.createTextNode('Подсветить заголовки (H1-H3)'));
    const imagesLabel = el('label', { className: 'toggle' });
    imagesLabel.append(imagesToggle, document.createTextNode('Показать img без alt'));

    const noteTitle = el('h3', { id: 'note-title' });
    const noteArea = el('textarea', { id: 'note', maxLength: 5000, placeholder: 'Ваша заметка' });
    const saveBtn = el('button', { type: 'button', id: 'save' }, 'Сохранить');
    const status = el('span', { className: 'status', id: 'status' });
    status.setAttribute('role', 'status');
    const noteRow = el('div', { className: 'row' });
    noteRow.append(saveBtn, status);

    body.append(pageTitle, stats, refreshBtn, headingsLabel, imagesLabel, noteTitle, noteArea, noteRow);
    panel.append(header, body);
    shadow.appendChild(panel);

    ui = { host, shadow, panel, collapseBtn, pageTitle, statValues, refreshBtn, headingsToggle, imagesToggle, noteTitle, noteArea, saveBtn, status };

    collapseBtn.addEventListener('click', () => {
      state.collapsed = !state.collapsed;
      syncUi();
    });
    refreshBtn.addEventListener('click', () => {
      refreshStats();
      for (const kind of Object.keys(state.highlights)) if (state.highlights[kind]) setHighlight(kind, true);
    });
    headingsToggle.addEventListener('change', () => setHighlight('headings', headingsToggle.checked));
    imagesToggle.addEventListener('change', () => setHighlight('images', imagesToggle.checked));
    saveBtn.addEventListener('click', saveNote);
  }

  function setStatus(text, isError = false) {
    if (!ui) return;
    ui.status.textContent = text;
    ui.status.className = isError ? 'status error' : 'status';
  }

  function syncUi() {
    if (!ui) return;
    ui.panel.className = state.collapsed ? 'panel collapsed' : 'panel';
    ui.collapseBtn.textContent = state.collapsed ? 'Развернуть' : 'Свернуть';
    ui.collapseBtn.setAttribute('aria-expanded', String(!state.collapsed));
    ui.headingsToggle.checked = state.highlights.headings;
    ui.imagesToggle.checked = state.highlights.images;
  }

  function refreshStats() {
    if (!ui) return null;
    const s = collectPageStats();
    ui.pageTitle.textContent = s.title;
    ui.noteTitle.textContent = `Заметка для ${s.hostname}`;
    ui.statValues.words.textContent = String(s.wordCount);
    ui.statValues.reading.textContent = `${s.readingTimeMin} мин`;
    ui.statValues.headings.textContent = String(s.headingsCount);
    ui.statValues.external.textContent = String(s.externalLinksCount);
    ui.statValues.noalt.textContent = String(s.imagesWithoutAlt);
    return s;
  }

  async function loadNote() {
    const res = await send('GET_DOMAIN_NOTE', { hostname: location.hostname });
    if (res.ok) ui.noteArea.value = res.note;
    else setStatus('Не удалось загрузить заметку', true);
  }

  async function saveNote() {
    const res = await send('SAVE_DOMAIN_NOTE', { hostname: location.hostname, text: ui.noteArea.value });
    if (res.ok) {
      setStatus(res.removed || ui.noteArea.value.trim() === '' ? 'Заметка удалена' : 'Сохранено');
      if (ui.noteArea.value.trim() === '') ui.noteArea.value = '';
    } else {
      setStatus(res.error || 'Ошибка сохранения', true);
    }
  }

  function snapshot() {
    return {
      ok: true,
      stats: collectPageStats(),
      widgetVisible: state.visible,
      collapsed: state.collapsed,
      highlights: { ...state.highlights }
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return false;
    const payload = message.payload || {};
    switch (message.type) {
      case 'GET_STATS':
        sendResponse(snapshot());
        break;
      case 'TOGGLE_WIDGET':
        setVisible(typeof payload.visible === 'boolean' ? payload.visible : !state.visible);
        sendResponse(snapshot());
        break;
      case 'SET_HIGHLIGHT':
        if (!setHighlight(payload.kind, payload.enabled)) {
          sendResponse({ ok: false, error: 'Неизвестный тип подсветки' });
        } else {
          sendResponse(snapshot());
        }
        break;
      case 'SYNC_NOTE':
        if (ui && payload.hostname === location.hostname) {
          ui.noteArea.value = typeof payload.text === 'string' ? payload.text : '';
          setStatus(ui.noteArea.value ? '' : 'Заметка удалена');
        }
        sendResponse({ ok: true });
        break;
      default:
        return false;
    }
    return false;
  });

  mountWidget();
  syncUi();
  refreshStats();
  loadNote();
})();
