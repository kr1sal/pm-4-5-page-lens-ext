const els = {
  status: document.getElementById('status'),
  inspector: document.getElementById('inspector'),
  pageTitle: document.getElementById('page-title'),
  stats: document.getElementById('stats'),
  toggleWidget: document.getElementById('toggle-widget'),
  hlHeadings: document.getElementById('hl-headings'),
  hlImages: document.getElementById('hl-images'),
  notes: document.getElementById('notes'),
  notesEmpty: document.getElementById('notes-empty')
};

const UNAVAILABLE = 'На этой странице инспектор недоступен';
let currentHostname = null;

function setStatus(text, ok = false) {
  els.status.textContent = text;
  els.status.className = ok ? 'status ok' : 'status';
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  if (!tab?.id) throw new Error('Активная вкладка не найдена');
  const response = await chrome.tabs.sendMessage(tab.id, message);
  if (!response) throw new Error('Нет ответа от страницы');
  return response;
}

function sendToBackground(message) {
  return chrome.runtime.sendMessage(message);
}

function renderStats(snapshot) {
  const s = snapshot.stats;
  els.pageTitle.textContent = s.title || s.hostname;
  const rows = [
    ['Слов', s.wordCount],
    ['Время чтения', `${s.readingTimeMin} мин`],
    ['Заголовки H1-H3', s.headingsCount],
    ['Ссылки (внешние)', `${s.linksCount} (${s.externalLinksCount})`],
    ['Картинки без alt', s.imagesWithoutAlt]
  ];
  els.stats.replaceChildren();
  for (const [label, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = String(value);
    els.stats.append(dt, dd);
  }
  renderControls(snapshot);
}

function renderControls(snapshot) {
  els.toggleWidget.setAttribute('aria-pressed', String(snapshot.widgetVisible));
  els.toggleWidget.textContent = snapshot.widgetVisible ? 'Скрыть виджет на странице' : 'Показать виджет на странице';
  els.hlHeadings.setAttribute('aria-pressed', String(snapshot.highlights.headings));
  els.hlImages.setAttribute('aria-pressed', String(snapshot.highlights.images));
}

function showUnavailable() {
  els.inspector.hidden = true;
  setStatus(UNAVAILABLE);
}

async function loadInspector() {
  try {
    const tab = await getActiveTab();
    currentHostname = tab?.url ? new URL(tab.url).hostname : null;
    const snapshot = await sendToActiveTab({ type: 'GET_STATS' });
    if (!snapshot.ok) throw new Error(snapshot.error || 'Ошибка');
    els.inspector.hidden = false;
    setStatus('');
    renderStats(snapshot);
  } catch {
    showUnavailable();
  }
}

async function command(message) {
  try {
    const snapshot = await sendToActiveTab(message);
    if (!snapshot.ok) throw new Error(snapshot.error);
    renderStats(snapshot);
  } catch {
    showUnavailable();
  }
}

function noteItem(note) {
  const li = document.createElement('li');
  li.className = 'note';
  li.dataset.hostname = note.hostname;

  const head = document.createElement('div');
  head.className = 'note-head';
  const link = document.createElement('a');
  link.className = 'note-host';
  link.href = `https://${note.hostname}`;
  link.textContent = note.hostname;
  link.dataset.action = 'open';
  const del = document.createElement('button');
  del.type = 'button';
  del.textContent = 'Удалить';
  del.dataset.action = 'delete';
  head.append(link, del);

  const text = document.createElement('p');
  text.className = 'note-text';
  text.textContent = note.text;
  li.append(head, text);
  return li;
}

async function loadNotes() {
  const res = await sendToBackground({ type: 'GET_ALL_NOTES' });
  const notes = res?.ok ? res.notes : [];
  els.notes.replaceChildren(...notes.map(noteItem));
  els.notesEmpty.hidden = notes.length > 0;
}

async function onNotesClick(event) {
  const target = event.target.closest('[data-action]');
  const item = target?.closest('[data-hostname]');
  if (!item) return;
  const hostname = item.dataset.hostname;

  if (target.dataset.action === 'open') {
    event.preventDefault();
    try {
      await chrome.tabs.create({ url: new URL(`https://${hostname}`).href });
    } catch {
      setStatus('Не удалось открыть адрес');
    }
  } else if (target.dataset.action === 'delete') {
    await sendToBackground({ type: 'SAVE_DOMAIN_NOTE', payload: { hostname, text: '' } });
    if (hostname === currentHostname) {
      try {
        await sendToActiveTab({ type: 'SYNC_NOTE', payload: { hostname, text: '' } });
      } catch {
        // вкладка без content script: синхронизировать нечего
      }
    }
    await loadNotes();
  }
}

els.toggleWidget.addEventListener('click', () => command({ type: 'TOGGLE_WIDGET' }));
els.hlHeadings.addEventListener('click', () => command({
  type: 'SET_HIGHLIGHT',
  payload: { kind: 'headings', enabled: els.hlHeadings.getAttribute('aria-pressed') !== 'true' }
}));
els.hlImages.addEventListener('click', () => command({
  type: 'SET_HIGHLIGHT',
  payload: { kind: 'images', enabled: els.hlImages.getAttribute('aria-pressed') !== 'true' }
}));
els.notes.addEventListener('click', onNotesClick);

await Promise.all([loadInspector(), loadNotes()]);
