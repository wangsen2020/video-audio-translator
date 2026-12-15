const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CaptionPipeline,
  splitCaptionSentences,
  splitAllSentences,
  splitLongUnpunctuatedClause
} = require('../src/core/caption-pipeline');

test('splitCaptionSentences separates committed sentence and active utterance', () => {
  const res = splitCaptionSentences('Hello everyone. Welcome to the live stream');
  assert.equal(res.committed, 'Hello everyone.');
  assert.equal(res.active, 'Welcome to the live stream');

  const ended = splitCaptionSentences('Hello everyone. Welcome to the live stream!');
  assert.equal(ended.committed, 'Welcome to the live stream!');
  assert.equal(ended.active, '');
});

test('splitAllSentences ignores abbreviations, decimals, ellipsis, and mid-sentence newlines', () => {
  const text =
    'Mr. Smith and Dr. Lee flew to the U.S.\nat 3.5 p.m., e.g. for an AI demo... Then they spoke!';
  const res = splitAllSentences(text);
  assert.equal(res.completed.length, 2);
  assert.equal(res.completed[0], 'Mr. Smith and Dr. Lee flew to the U.S. at 3.5 p.m., e.g. for an AI demo...');
  assert.equal(res.completed[1], 'Then they spoke!');
  assert.equal(res.active, '');
});

test('CaptionPipeline avoids duplicate emits on whitespace-only differences', () => {
  const pipeline = new CaptionPipeline({ maxActiveChars: 60, settleMs: 0, pauseMs: 0 });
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

test('CaptionPipeline settles closed sentences for 300ms and revises in place instead of duplicating', () => {
  let now = 1000;
  const pipeline = new CaptionPipeline({ settleMs: 300, pauseMs: 1400, nowFn: () => now });

  // Closed sentence enters settling buffer at t=1000 (not emitted yet)
  const p1 = pipeline.push('As an Elon company, we know there will be a lot of attention.');
  assert.deepEqual(p1.newlyCommitted, []);

  // LiveCaptions extends the same sentence at t=1150 -> still in settling, not emitted prematurely
  now = 1150;
  const p2 = pipeline.push('As an Elon company, we know there will be a lot of attention, good or bad.');
  assert.deepEqual(p2.newlyCommitted, []);

  // Before 300ms elapsed (t=1300) -> still waiting
  now = 1300;
  assert.equal(pipeline.flushSettled(), null);

  // At t=1460 (>300ms since 1150) -> emits ONCE with final settled text
  now = 1460;
  const flushed = pipeline.flushSettled();
  assert.deepEqual(flushed.newlyCommitted, [
    'As an Elon company, we know there will be a lot of attention, good or bad.'
  ]);

  // If LiveCaptions later tweaks that sentence again after another sentence precedes it, emit revise instead of duplicate
  now = 1800;
  const p3 = pipeline.push(
    'Earlier sentence. As an Elon company, we know there will be a lot of attention, good or bad, for the first surgery.'
  );
  // Wait for settle or flush via subsequent text
  now = 2200;
  const p4 = pipeline.push(
    'Earlier sentence. As an Elon company, we know there will be a lot of attention, good or bad, for the first surgery. Next sentence begins'
  );
  // Should revise the previous line rather than adding a duplicate line
  assert.equal(p4.newlyCommitted.length, 0);
  assert.equal(p4.revisedSentences.length, 1);
  assert.equal(
    p4.revisedSentences[0].text,
    'As an Elon company, we know there will be a lot of attention, good or bad, for the first surgery.'
  );
});

test('CaptionPipeline flushes unpunctuated speech after 1400ms pause', () => {
  let now = 1000;
  const pipeline = new CaptionPipeline({ settleMs: 300, pauseMs: 1400, nowFn: () => now });

  const p1 = pipeline.push('We are testing live speech without punctuation');
  assert.deepEqual(p1.newlyCommitted, []);
  assert.equal(p1.active, 'We are testing live speech without punctuation');

  now = 2000; // only 1000ms pause
  assert.equal(pipeline.flushPaused(), null);

  now = 2450; // 1450ms pause >= 1400ms
  const paused = pipeline.flushPaused();
  assert.deepEqual(paused.newlyCommitted, ['We are testing live speech without punctuation']);
  assert.equal(paused.active, '');

  // Subsequent new words continue cleanly without re-emitting the paused phrase
  now = 2700;
  const p2 = pipeline.push('We are testing live speech without punctuation and now continuing');
  assert.equal(p2.active, 'and now continuing');
});

test('splitLongUnpunctuatedClause splits long unpunctuated run-on text at clause boundary', () => {
  const longSpeech =
    'Today we are going to build a brand new real time translator for Windows eleven, and it will also support local models without any flickering';
  const split = splitLongUnpunctuatedClause(longSpeech, { minWords: 20, minChars: 120 });
  assert.ok(split);
  assert.equal(split.head, 'Today we are going to build a brand new real time translator for Windows eleven,');
  assert.equal(split.tail, 'and it will also support local models without any flickering');
});

test('CaptionPipeline seeds historical buffer on first push and extracts multi-sentence increments cleanly', () => {
  const pipeline = new CaptionPipeline({ settleMs: 0, pauseMs: 0 });
  const first = pipeline.push('Old one. Old two. Current sentence. Starting next');
  assert.deepEqual(first.newlyCommitted, ['Current sentence.']);
  assert.equal(first.active, 'Starting next');

  const tweak = pipeline.push('Old one. Old two. Current sentence! Starting next phrase');
  assert.deepEqual(tweak.newlyCommitted, []);
  assert.equal(tweak.active, 'Starting next phrase');

  const next = pipeline.push('Old two. Current sentence! Starting next phrase. And another one. Trailing');
  assert.deepEqual(next.newlyCommitted, ['Starting next phrase.', 'And another one.']);
  assert.equal(next.active, 'Trailing');
});
