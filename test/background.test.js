import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createChrome, dispatchMessage } from './helpers/chromeMock.js';

const env = createChrome();
globalThis.chrome = env.chrome;
await import('../page-lens-ext/background.js');

const listeners = chrome.runtime.onMessage.listeners;
const call = (type, payload) => dispatchMessage(listeners, { type, payload });

beforeEach(async () => {
  await chrome.storage.local.clear();
});

test('слушатель onMessage один, синхронный (не async), и возвращает true для асинхронного ответа', () => {
  assert.equal(listeners.length, 1);
  assert.notEqual(listeners[0].constructor.name, 'AsyncFunction');
  let responded = false;
  const result = listeners[0]({ type: 'GET_ALL_NOTES' }, {}, () => { responded = true; });
  assert.equal(result, true);
  assert.equal(responded, false);
});

test('чужие и некорректные сообщения игнорируются', async () => {
  assert.equal(listeners[0]({ type: 'GET_STATS' }, {}, () => {}), false);
  assert.equal(listeners[0](null, {}, () => {}), false);
  assert.equal(listeners[0]({}, {}, () => {}), false);
  assert.equal(await call('SOMETHING_ELSE', {}), undefined);
});

test('GET_DOMAIN_NOTE: пустая строка, если заметки нет', async () => {
  assert.deepEqual(await call('GET_DOMAIN_NOTE', { hostname: 'a.com' }), { ok: true, note: '', updatedAt: null });
});

test('SAVE_DOMAIN_NOTE + GET_DOMAIN_NOTE: сохраняет с updatedAt', async () => {
  const saved = await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: 'Привет' });
  assert.equal(saved.ok, true);
  assert.ok(!Number.isNaN(Date.parse(saved.updatedAt)));
  const got = await call('GET_DOMAIN_NOTE', { hostname: 'a.com' });
  assert.deepEqual([got.ok, got.note], [true, 'Привет']);
  assert.equal(got.updatedAt, saved.updatedAt);
});

test('заметки хранятся по доменам независимо', async () => {
  await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: 'A' });
  await call('SAVE_DOMAIN_NOTE', { hostname: 'b.com', text: 'B' });
  assert.equal((await call('GET_DOMAIN_NOTE', { hostname: 'a.com' })).note, 'A');
  assert.equal((await call('GET_DOMAIN_NOTE', { hostname: 'b.com' })).note, 'B');
});

test('SAVE_DOMAIN_NOTE: пустой или пробельный текст удаляет заметку', async () => {
  await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: 'X' });
  const res = await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: '   ' });
  assert.deepEqual(res, { ok: true, removed: true });
  assert.equal((await call('GET_DOMAIN_NOTE', { hostname: 'a.com' })).note, '');
  assert.deepEqual((await call('GET_ALL_NOTES')).notes, []);
  assert.deepEqual(await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: '' }), { ok: true, removed: false });
});

test('SAVE_DOMAIN_NOTE: обновление перезаписывает текст и updatedAt', async () => {
  const first = await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: 'v1' });
  await new Promise((r) => setTimeout(r, 5));
  const second = await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: 'v2' });
  assert.notEqual(first.updatedAt, second.updatedAt);
  assert.equal((await call('GET_DOMAIN_NOTE', { hostname: 'a.com' })).note, 'v2');
});

test('GET_ALL_NOTES: список доменов, новые сверху', async () => {
  await call('SAVE_DOMAIN_NOTE', { hostname: 'old.com', text: '1' });
  await new Promise((r) => setTimeout(r, 5));
  await call('SAVE_DOMAIN_NOTE', { hostname: 'new.com', text: '2' });
  const res = await call('GET_ALL_NOTES');
  assert.equal(res.ok, true);
  assert.deepEqual(res.notes.map((n) => n.hostname), ['new.com', 'old.com']);
  assert.deepEqual(Object.keys(res.notes[0]).sort(), ['hostname', 'text', 'updatedAt']);
});

test('валидация: некорректный hostname и слишком длинная заметка', async () => {
  for (const hostname of [undefined, '', 5, 'x'.repeat(300)]) {
    assert.equal((await call('GET_DOMAIN_NOTE', { hostname })).ok, false);
    assert.equal((await call('SAVE_DOMAIN_NOTE', { hostname, text: 'x' })).ok, false);
  }
  assert.equal((await call('GET_DOMAIN_NOTE')).ok, false);
  const long = await call('SAVE_DOMAIN_NOTE', { hostname: 'a.com', text: 'x'.repeat(5001) });
  assert.equal(long.ok, false);
  assert.equal((await call('GET_ALL_NOTES')).notes.length, 0);
});

test('ошибка хранилища превращается в {ok:false}, а не в повисший ответ', async () => {
  const original = chrome.storage.local.get;
  chrome.storage.local.get = async () => { throw new Error('boom'); };
  const res = await call('GET_DOMAIN_NOTE', { hostname: 'a.com' });
  chrome.storage.local.get = original;
  assert.deepEqual(res, { ok: false, error: 'boom' });
});

test('параллельные сохранения разных доменов не теряются', async () => {
  await Promise.all(Array.from({ length: 15 }, (_, i) => call('SAVE_DOMAIN_NOTE', { hostname: `d${i}.com`, text: String(i) })));
  assert.equal((await call('GET_ALL_NOTES')).notes.length, 15);
});

test('в background.js нет обращений к DOM и глобального состояния', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../page-lens-ext/background.js', import.meta.url), 'utf8');
  assert.ok(!/\bdocument\b|\bwindow\b|localStorage/.test(src));
});
