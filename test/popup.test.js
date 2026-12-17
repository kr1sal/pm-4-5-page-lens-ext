import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createChrome, dispatchMessage } from './helpers/chromeMock.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'page-lens-ext');
const env = createChrome();
const chromeMock = env.chrome;
globalThis.chrome = chromeMock;
await import('../page-lens-ext/background.js');

const html = fs.readFileSync(path.join(root, 'popup', 'popup.html'), 'utf8');
const dom = new JSDOM(html, { url: 'chrome-extension://abc/popup/popup.html' });
globalThis.document = dom.window.document;

const tabLog = [];
let activeTab;
let contentState;
let contentAvailable;

function resetContent() {
  contentState = {
    stats: { title: 'Страница <i>1</i>', hostname: 'example.com', wordCount: 1234, readingTimeMin: 7, headingsCount: 5, linksCount: 40, externalLinksCount: 12, imagesWithoutAlt: 3 },
    widgetVisible: true,
    collapsed: false,
    highlights: { headings: false, images: false }
  };
}
const snapshot = () => ({ ok: true, ...structuredClone(contentState) });

chromeMock.runtime.sendMessage = (message) => dispatchMessage(chromeMock.runtime.onMessage.listeners, message);
chromeMock.tabs.query = async () => (activeTab ? [activeTab] : []);
chromeMock.tabs.sendMessage = async (tabId, message) => {
  tabLog.push({ tabId, message });
  if (!contentAvailable) throw new Error('Could not establish connection. Receiving end does not exist.');
  const { type, payload = {} } = message;
  if (type === 'TOGGLE_WIDGET') contentState.widgetVisible = !contentState.widgetVisible;
  if (type === 'SET_HIGHLIGHT') contentState.highlights[payload.kind] = payload.enabled;
  return snapshot();
};
const created = [];
chromeMock.tabs.create = async (props) => { created.push(props); return props; };

await chrome.storage.local.set({
  domainNotes: {
    'example.com': { text: 'Заметка про example <b>x</b>', updatedAt: '2026-02-01T00:00:00.000Z' },
    'old.org': { text: 'Старая', updatedAt: '2026-01-01T00:00:00.000Z' }
  }
});
activeTab = { id: 7, url: 'https://example.com/page', title: 'T' };
contentAvailable = true;
resetContent();
await import('../page-lens-ext/popup/popup.js');
await new Promise((r) => setTimeout(r, 20));

const settle = () => new Promise((r) => setTimeout(r, 10));
const $ = (id) => document.getElementById(id);
const click = async (el) => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await settle(); await settle(); };
const notes = () => [...document.querySelectorAll('#notes > li')];

beforeEach(() => {
  tabLog.length = 0;
  created.length = 0;
  contentAvailable = true;
  activeTab = { id: 7, url: 'https://example.com/page', title: 'T' };
});

test('popup.html без inline-скриптов и onclick; скрипт как module', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
  assert.ok(!/\son[a-z]+\s*=/i.test(html));
  assert.match(html, /<script type="module" src="popup\.js">/);
});

test('при открытии отправляет GET_STATS в активную вкладку и показывает статистику', () => {
  assert.equal(tabLog[0], undefined, 'лог очищен beforeEach');
  assert.equal($('inspector').hidden, false);
  assert.equal($('status').textContent, '');
  const text = $('stats').textContent;
  assert.match(text, /1234/);
  assert.match(text, /7 мин/);
  assert.match(text, /40 \(12\)/);
  assert.match(text, /Картинки без alt3/);
});

test('заголовок страницы выводится как текст, а не HTML', () => {
  assert.equal($('page-title').textContent, 'Страница <i>1</i>');
  assert.equal($('page-title').querySelector('i'), null);
});

test('кнопка «Скрыть виджет» шлёт TOGGLE_WIDGET и меняет подпись и состояние', async () => {
  await click($('toggle-widget'));
  assert.deepEqual(tabLog.at(-1), { tabId: 7, message: { type: 'TOGGLE_WIDGET' } });
  assert.equal($('toggle-widget').getAttribute('aria-pressed'), 'false');
  assert.equal($('toggle-widget').textContent, 'Показать виджет на странице');
  await click($('toggle-widget'));
  assert.equal($('toggle-widget').textContent, 'Скрыть виджет на странице');
});

test('подсветка заголовков и img: SET_HIGHLIGHT с нужными параметрами', async () => {
  await click($('hl-headings'));
  assert.deepEqual(tabLog.at(-1).message, { type: 'SET_HIGHLIGHT', payload: { kind: 'headings', enabled: true } });
  assert.equal($('hl-headings').getAttribute('aria-pressed'), 'true');
  await click($('hl-images'));
  assert.deepEqual(tabLog.at(-1).message, { type: 'SET_HIGHLIGHT', payload: { kind: 'images', enabled: true } });
  await click($('hl-headings'));
  assert.deepEqual(tabLog.at(-1).message.payload, { kind: 'headings', enabled: false });
  assert.equal($('hl-headings').getAttribute('aria-pressed'), 'false');
  assert.equal($('hl-images').getAttribute('aria-pressed'), 'true');
});

test('состояние из виджета видно в popup: GET_STATS возвращает актуальные highlights', async () => {
  contentState.highlights.images = true;
  contentState.widgetVisible = false;
  await click($('hl-headings'));
  assert.equal($('hl-images').getAttribute('aria-pressed'), 'true');
  assert.equal($('toggle-widget').getAttribute('aria-pressed'), 'false');
  contentState.highlights = { headings: false, images: false };
  contentState.widgetVisible = true;
  await click($('hl-headings'));
  await click($('hl-headings'));
});

test('список заметок: домены из GET_ALL_NOTES, новые сверху, текст как текст', () => {
  const items = notes();
  assert.deepEqual(items.map((li) => li.dataset.hostname), ['example.com', 'old.org']);
  assert.equal(items[0].querySelector('.note-text').textContent, 'Заметка про example <b>x</b>');
  assert.equal(items[0].querySelector('b'), null);
  assert.equal($('notes-empty').hidden, true);
});

test('переход на домен открывает вкладку', async () => {
  await click(notes()[1].querySelector('a'));
  assert.deepEqual(created, [{ url: 'https://old.org/' }]);
});

test('удаление заметки чужого домена: только из storage, во вкладку SYNC_NOTE не шлётся', async () => {
  await click(notes()[1].querySelector('[data-action="delete"]'));
  assert.deepEqual(notes().map((li) => li.dataset.hostname), ['example.com']);
  const { domainNotes } = await chrome.storage.local.get('domainNotes');
  assert.equal(domainNotes['old.org'], undefined);
  assert.equal(tabLog.filter((t) => t.message.type === 'SYNC_NOTE').length, 0);
});

test('удаление заметки текущего домена: отправляет SYNC_NOTE во вкладку', async () => {
  await click(notes()[0].querySelector('[data-action="delete"]'));
  const sync = tabLog.find((t) => t.message.type === 'SYNC_NOTE');
  assert.deepEqual(sync, { tabId: 7, message: { type: 'SYNC_NOTE', payload: { hostname: 'example.com', text: '' } } });
  assert.equal(notes().length, 0);
  assert.equal($('notes-empty').hidden, false);
});

test('системная страница: «На этой странице инспектор недоступен», без необработанных ошибок', async () => {
  activeTab = { id: 9, url: 'chrome://extensions', title: 'Extensions' };
  contentAvailable = false;
  await click($('toggle-widget'));
  assert.equal($('status').textContent, 'На этой странице инспектор недоступен');
  assert.equal($('inspector').hidden, true);
});

test('нет активной вкладки: понятный статус вместо падения', async () => {
  activeTab = undefined;
  await click($('hl-images'));
  assert.equal($('status').textContent, 'На этой странице инспектор недоступен');
});

test('в popup.js нет innerHTML и вызов tabs.sendMessage обёрнут в try/catch', () => {
  const src = fs.readFileSync(path.join(root, 'popup', 'popup.js'), 'utf8');
  assert.ok(!/innerHTML/.test(src));
  assert.match(src, /try \{[\s\S]*sendToActiveTab[\s\S]*\} catch/);
});
