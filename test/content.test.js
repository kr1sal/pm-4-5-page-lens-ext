import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createChrome, dispatchMessage } from './helpers/chromeMock.js';
import { PAGE_HTML, words } from './helpers/fixture.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'page-lens-ext');
const contentSrc = fs.readFileSync(path.join(root, 'content', 'content.js'), 'utf8');

const bg = createChrome();
globalThis.chrome = bg.chrome;
await import('../page-lens-ext/background.js');

let dom;
let win;
let doc;
let contentListeners;

function innerTextPolyfill(window) {
  const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT']);
  function walk(node, out) {
    if (node.nodeType === 3) { out.push(node.textContent); return; }
    if (node.nodeType !== 1 || skip.has(node.tagName)) return;
    if (window.getComputedStyle(node).display === 'none') return;
    for (const child of node.childNodes) walk(child, out);
    out.push(' ');
  }
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    get() { const out = []; walk(this, out); return out.join(''); },
    configurable: true
  });
}

function boot({ url = 'https://example.com/page', html = PAGE_HTML } = {}) {
  dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  win = dom.window;
  doc = win.document;
  innerTextPolyfill(win);
  contentListeners = [];
  win.chrome = {
    runtime: {
      sendMessage(message, callback) {
        dispatchMessage(bg.chrome.runtime.onMessage.listeners, message).then((res) => callback && callback(res));
      },
      onMessage: { addListener: (fn) => contentListeners.push(fn) },
      lastError: undefined
    }
  };
  win.eval(contentSrc);
}

const toContent = (type, payload) => dispatchMessage(contentListeners, { type, payload });
const settle = () => new Promise((r) => setTimeout(r, 15));
const shadow = () => doc.getElementById('page-lens-host').shadowRoot;
const q = (sel) => shadow().querySelector(sel);
const clickIn = async (sel) => { q(sel).dispatchEvent(new win.MouseEvent('click', { bubbles: true })); await settle(); };
const toggleIn = async (sel) => { const c = q(sel); c.checked = !c.checked; c.dispatchEvent(new win.Event('change', { bubbles: true })); await settle(); };

beforeEach(async () => {
  await chrome.storage.local.clear();
  boot();
  await settle();
});

afterEach(() => win.close());

test('collectPageStats через GET_STATS: слова, чтение, заголовки, ссылки, img без alt', async () => {
  const res = await toContent('GET_STATS');
  assert.equal(res.ok, true);
  const s = res.stats;
  assert.equal(s.title, 'Тестовая страница');
  assert.equal(s.hostname, 'example.com');
  assert.equal(s.wordCount, 418);
  assert.equal(s.readingTimeMin, Math.ceil(s.wordCount / 200));
  assert.equal(s.headingsCount, 3);
  assert.equal(s.linksCount, 6);
  assert.equal(s.externalLinksCount, 2);
  assert.equal(s.imagesWithoutAlt, 3);
});

test('скрытый текст и скрипты не считаются словами', async () => {
  const { stats } = await toContent('GET_STATS');
  assert.ok(stats.wordCount < 500, `слов: ${stats.wordCount}`);
});

test('время чтения: минимум 1 минута и округление вверх', async () => {
  win.close();
  boot({ html: '<html><head><title>t</title></head><body><p>раз два три</p></body></html>' });
  assert.equal((await toContent('GET_STATS')).stats.readingTimeMin, 1);
  win.close();
  boot({ html: `<html><body><p>${words(401)}</p></body></html>` });
  const { stats } = await toContent('GET_STATS');
  assert.equal(stats.wordCount, 401);
  assert.equal(stats.readingTimeMin, 3);
  win.close();
  boot({ html: `<html><body><p>${words(200)}</p></body></html>` });
  assert.equal((await toContent('GET_STATS')).stats.readingTimeMin, 1);
});

test('виджет: host #page-lens-host с открытым shadow root', () => {
  const host = doc.getElementById('page-lens-host');
  assert.ok(host);
  assert.equal(host.shadowRoot.mode, 'open');
  assert.equal(doc.querySelectorAll('#page-lens-host').length, 1);
});

test('виджет изолирован: стили внутри shadow, :host all: initial, ничего не добавлено в head', () => {
  const css = q('style').textContent;
  assert.match(css, /:host\s*\{[^}]*all:\s*initial/);
  assert.match(css, /z-index:\s*2147483647/);
  assert.match(css, /position:\s*fixed/);
  assert.equal(doc.head.querySelectorAll('style').length, 1);
  assert.equal(doc.body.querySelectorAll('.panel, #save, #refresh').length, 0);
  assert.equal(doc.getElementById('site-button').getAttribute('style'), 'padding:7px');
});

test('виджет не мешает подсчёту слов (повторный подсчёт не растёт)', async () => {
  const first = (await toContent('GET_STATS')).stats.wordCount;
  await clickIn('#refresh');
  const second = (await toContent('GET_STATS')).stats.wordCount;
  assert.equal(first, second);
  assert.equal(doc.getElementById('page-lens-host').style.display, '');
});

test('виджет показывает метрики и заметку для домена', () => {
  const text = shadow().textContent;
  assert.match(text, /Page Lens/);
  assert.match(text, /Заметка для example\.com/);
  assert.match(text, /Слов/);
  assert.match(text, /3 мин|2 мин/);
  assert.match(text, /Картинки без alt/);
  assert.equal(q('#hl-headings').type, 'checkbox');
});

test('безопасный рендер: заголовок страницы с HTML выводится как текст', async () => {
  win.close();
  boot({ html: '<html><head><title><b>жирный</b><img src=x onerror=alert(1)></title></head><body><p>текст</p></body></html>' });
  await settle();
  assert.equal(shadow().querySelectorAll('b, img').length, 0);
  assert.match(q('.page-title').textContent, /<b>жирный<\/b>/);
});

test('сворачивание и разворачивание', async () => {
  assert.equal(q('.panel').classList.contains('collapsed'), false);
  await clickIn('#collapse');
  assert.equal(q('.panel').classList.contains('collapsed'), true);
  assert.equal(q('#collapse').textContent, 'Развернуть');
  assert.match(shadow().querySelector('style').textContent, /\.collapsed \.body\s*\{\s*display:\s*none/);
  await clickIn('#collapse');
  assert.equal(q('.panel').classList.contains('collapsed'), false);
  assert.equal(q('#collapse').textContent, 'Свернуть');
});

test('подсветка заголовков H1-H3 через виджет: синий outline, не трогает h4, снимается', async () => {
  const h = [...doc.querySelectorAll('h1, h2, h3')];
  await toggleIn('#hl-headings');
  for (const el of h) assert.match(el.style.outline, /2px solid/);
  assert.equal(doc.querySelector('h4').style.outline, '');
  assert.equal(h[0].style.getPropertyValue('outline'), '2px solid #2563eb');
  assert.equal((await toContent('GET_STATS')).highlights.headings, true);
  await toggleIn('#hl-headings');
  for (const el of h) assert.equal(el.style.outline, '');
  assert.equal((await toContent('GET_STATS')).highlights.headings, false);
});

test('подсветка img без alt: красный outline только у картинок без alt', async () => {
  await toggleIn('#hl-images');
  const imgs = [...doc.querySelectorAll('img')];
  const marked = imgs.filter((i) => i.style.getPropertyValue('outline') === '3px solid #dc2626');
  assert.equal(marked.length, 3);
  assert.equal(imgs[0].style.outline, '');
  await toggleIn('#hl-images');
  assert.equal(imgs.filter((i) => i.style.outline !== '').length, 0);
});

test('подсветка возвращает прежний inline outline элемента', async () => {
  doc.querySelector('h1').style.setProperty('outline', '1px dotted green');
  await toContent('SET_HIGHLIGHT', { kind: 'headings', enabled: true });
  assert.equal(doc.querySelector('h1').style.getPropertyValue('outline'), '2px solid #2563eb');
  await toContent('SET_HIGHLIGHT', { kind: 'headings', enabled: false });
  assert.equal(doc.querySelector('h1').style.getPropertyValue('outline'), '1px dotted green');
});

test('SET_HIGHLIGHT из popup переключает чекбокс в виджете (и ответ содержит состояние)', async () => {
  const res = await toContent('SET_HIGHLIGHT', { kind: 'images', enabled: true });
  assert.equal(res.ok, true);
  assert.equal(res.highlights.images, true);
  assert.equal(q('#hl-images').checked, true);
  assert.equal(q('#hl-headings').checked, false);
  await toContent('SET_HIGHLIGHT', { kind: 'images', enabled: false });
  assert.equal(q('#hl-images').checked, false);
});

test('SET_HIGHLIGHT: неизвестный тип даёт ok:false', async () => {
  assert.equal((await toContent('SET_HIGHLIGHT', { kind: 'bogus', enabled: true })).ok, false);
});

test('«Обновить» пересчитывает метрики для динамически изменённой страницы', async () => {
  const before = shadow().querySelector('dd:last-of-type').textContent;
  doc.body.insertAdjacentHTML('beforeend', '<img src="z.png"><img src="y.png">');
  await clickIn('#refresh');
  const after = shadow().querySelector('dd:last-of-type').textContent;
  assert.equal(Number(after), Number(before) + 2);
});

test('«Обновить» заново применяет активную подсветку к новым элементам', async () => {
  await toggleIn('#hl-images');
  doc.body.insertAdjacentHTML('beforeend', '<img id="late" src="z.png">');
  assert.equal(doc.getElementById('late').style.outline, '');
  await clickIn('#refresh');
  assert.equal(doc.getElementById('late').style.getPropertyValue('outline'), '3px solid #dc2626');
});

test('TOGGLE_WIDGET скрывает и показывает весь Shadow Host', async () => {
  const host = doc.getElementById('page-lens-host');
  let res = await toContent('TOGGLE_WIDGET');
  assert.equal(res.widgetVisible, false);
  assert.equal(host.style.display, 'none');
  res = await toContent('TOGGLE_WIDGET');
  assert.equal(res.widgetVisible, true);
  assert.equal(host.style.display, '');
  res = await toContent('TOGGLE_WIDGET', { visible: false });
  assert.equal(res.widgetVisible, false);
});

test('GET_STATS отражает свёрнутость виджета', async () => {
  await clickIn('#collapse');
  assert.equal((await toContent('GET_STATS')).collapsed, true);
});

test('заметка: загружается из background при старте', async () => {
  win.close();
  await chrome.storage.local.set({ domainNotes: { 'example.com': { text: 'Старая заметка', updatedAt: '2026-01-01T00:00:00.000Z' } } });
  boot();
  await settle();
  assert.equal(q('#note').value, 'Старая заметка');
});

test('заметка: «Сохранить» отправляет SAVE_DOMAIN_NOTE и показывает «Сохранено»', async () => {
  q('#note').value = 'Моя заметка';
  await clickIn('#save');
  assert.equal(q('#status').textContent, 'Сохранено');
  const { domainNotes } = await chrome.storage.local.get({ domainNotes: {} });
  assert.equal(domainNotes['example.com'].text, 'Моя заметка');
  assert.ok(domainNotes['example.com'].updatedAt);
});

test('заметка: пустое поле удаляет запись', async () => {
  q('#note').value = 'x';
  await clickIn('#save');
  q('#note').value = '  ';
  await clickIn('#save');
  const { domainNotes } = await chrome.storage.local.get({ domainNotes: {} });
  assert.equal(domainNotes['example.com'], undefined);
  assert.equal(q('#status').textContent, 'Заметка удалена');
});

test('заметка привязана к домену: на другом домене своя заметка', async () => {
  q('#note').value = 'для example';
  await clickIn('#save');
  win.close();
  boot({ url: 'https://another.org/' });
  await settle();
  assert.equal(q('#note').value, '');
  assert.match(q('#note-title').textContent, /another\.org/);
});

test('SYNC_NOTE очищает поле заметки в открытом виджете (только для своего домена)', async () => {
  q('#note').value = 'будет удалена';
  await toContent('SYNC_NOTE', { hostname: 'other.org', text: '' });
  assert.equal(q('#note').value, 'будет удалена');
  await toContent('SYNC_NOTE', { hostname: 'example.com', text: '' });
  assert.equal(q('#note').value, '');
});

test('нет связи с background: виджет показывает ошибку и не падает', async () => {
  win.close();
  boot();
  win.chrome.runtime.sendMessage = () => { throw new Error('Extension context invalidated.'); };
  await clickIn('#save');
  assert.match(q('#status').textContent, /Нет связи|Ошибка/);
  assert.ok(q('#status').classList.contains('error'));
});

test('повторная инъекция не создаёт второй виджет и второй слушатель', () => {
  const listenersBefore = contentListeners.length;
  win.eval(contentSrc);
  assert.equal(doc.querySelectorAll('#page-lens-host').length, 1);
  assert.equal(contentListeners.length, listenersBefore);
});

test('слушатель сообщений контента не async; чужие сообщения игнорируются', () => {
  assert.notEqual(contentListeners[0].constructor.name, 'AsyncFunction');
  assert.equal(contentListeners[0]({ type: 'GET_ALL_NOTES' }, {}, () => {}), false);
  assert.equal(contentListeners[0](undefined, {}, () => {}), false);
});

test('в content.js нет innerHTML, eval и inline-обработчиков', () => {
  assert.ok(!/innerHTML|insertAdjacentHTML|\beval\(/.test(contentSrc));
});
