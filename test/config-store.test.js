const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ConfigStore, DEFAULT_CONFIG, clampBounds } = require('../src/core/config-store');

test('ConfigStore creates, updates, and reloads config atomically', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vat-cfg-'));
  try {
    const store = new ConfigStore(dir);
    const initial = store.load();
    assert.equal(initial.theme, DEFAULT_CONFIG.theme);
    assert.equal(initial.fontSize, 16);
    assert.equal(initial.originalFontSize, 13);
    assert.equal(initial.maxHistoryLines, 10);
    assert.equal(initial.translationTiming, 'sentence');
    assert.equal(initial.sourceLang, 'en-US');

    const updated = store.update({
      theme: 'qq-green',
      fontSize: 34,
      maxHistoryLines: 14,
      translationTiming: 'realtime',
      sourceLang: 'ja-JP',
      bounds: { x: 120, y: 500, width: 900, height: 180 },
      translator: { provider: 'deepl', deeplApiKey: 'abc:fx' }
    });
    assert.equal(updated.theme, 'qq-green');
    assert.equal(updated.fontSize, 34);
    assert.equal(updated.maxHistoryLines, 14);
    assert.equal(updated.translationTiming, 'realtime');
    assert.equal(updated.sourceLang, 'ja-JP');
    assert.equal(updated.translator.provider, 'deepl');
    assert.equal(updated.translator.deeplApiKey, 'abc:fx');

    const reloaded = new ConfigStore(dir).load();
    assert.equal(reloaded.theme, 'qq-green');
    assert.equal(reloaded.fontSize, 34);
    assert.deepEqual(reloaded.bounds, { x: 120, y: 500, width: 900, height: 180 });
    assert.equal(reloaded.translator.deeplApiKey, 'abc:fx');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clampBounds keeps window inside primary or active display workArea', () => {
  const areas = [
    { x: 0, y: 0, width: 1920, height: 1040 },
    { x: 1920, y: 0, width: 1920, height: 1040 }
  ];

  const centered = clampBounds({ x: null, y: null, width: 860, height: 156 }, areas);
  assert.equal(centered.x, 530);
  assert.equal(centered.y, 1040 - 156 - 48);

  const offscreen = clampBounds({ x: -500, y: 5000, width: 860, height: 156 }, areas);
  assert.equal(offscreen.x, 0);
  assert.equal(offscreen.y, 1040 - 156);

  const secondMonitor = clampBounds({ x: 2100, y: 300, width: 800, height: 140 }, areas);
  assert.equal(secondMonitor.x, 2100);
  assert.equal(secondMonitor.y, 300);
});
