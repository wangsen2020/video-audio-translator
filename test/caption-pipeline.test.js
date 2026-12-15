const test = require('node:test');
const assert = require('node:assert/strict');
const { CaptionPipeline, splitCaptionSentences } = require('../src/core/caption-pipeline');

test('splitCaptionSentences separates committed sentence and active utterance', () => {
  const res = splitCaptionSentences('Hello everyone. Welcome to the live stream');
  assert.equal(res.committed, 'Hello everyone.');
  assert.equal(res.active, 'Welcome to the live stream');

  const ended = splitCaptionSentences('Hello everyone. Welcome to the live stream!');
  assert.equal(ended.committed, 'Welcome to the live stream!');
  assert.equal(ended.active, '');
});

test('CaptionPipeline avoids duplicate emits on whitespace-only differences', () => {
  const pipeline = new CaptionPipeline({ maxActiveChars: 60 });
  const a = pipeline.push('This is   a   test');
  assert.equal(a.changed, true);
  assert.equal(a.displayOriginal, 'This is a test');

  const b = pipeline.push('This is a test  \r\n ');
  assert.equal(b.changed, false);

  const longText = 'word '.repeat(30).trim();
  const c = pipeline.push(longText);
  assert.equal(c.changed, true);
  assert.ok(c.active.length <= 60);
});
