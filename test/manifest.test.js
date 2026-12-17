import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'page-lens-ext');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

test('manifest V3, разрешения storage и activeTab, без лишних прав', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Page Lens');
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'storage']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.background.type, 'module');
});

test('content_scripts: http/https, document_idle, content/content.js', () => {
  const [cs] = manifest.content_scripts;
  assert.deepEqual(cs.matches, ['https://*/*', 'http://*/*']);
  assert.deepEqual(cs.js, ['content/content.js']);
  assert.equal(cs.run_at, 'document_idle');
  assert.notEqual(cs.all_frames, true);
});

test('все файлы из manifest существуют', () => {
  const files = [manifest.background.service_worker, manifest.action.default_popup, ...manifest.content_scripts[0].js, ...Object.values(manifest.icons)];
  for (const f of files) assert.ok(fs.existsSync(path.join(root, f)), f);
});

test('content.js не ES-модуль (content scripts загружаются как классические скрипты)', () => {
  const src = fs.readFileSync(path.join(root, 'content', 'content.js'), 'utf8');
  assert.ok(!/^\s*(import|export)\s/m.test(src));
});
