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

test('CaptionPipeline settles closed sentences and revises in place instead of duplicating', () => {
  let now = 1000;
  const pipeline = new CaptionPipeline({ settleMs: 850, shortSettleMs: 1600, pauseMs: 1600, nowFn: () => now });

  // Closed sentence enters settling buffer at t=1000 (not emitted yet)
  const p1 = pipeline.push('We know there will be a lot of attention.');
  assert.deepEqual(p1.newlyCommitted, []);

  // LiveCaptions extends the same sentence at t=1400 -> still in settling, not emitted prematurely
  now = 1400;
  const p2 = pipeline.push('We know there will be a lot of attention right now.');
  assert.deepEqual(p2.newlyCommitted, []);

  // Before 850ms elapsed (t=1900) -> still waiting
  now = 1900;
  assert.equal(pipeline.flushSettled(), null);

  // At t=2300 (>850ms since 1400) -> emits ONCE with final settled text
  now = 2300;
  const flushed = pipeline.flushSettled();
  assert.deepEqual(flushed.newlyCommitted, [
    'We know there will be a lot of attention right now.'
  ]);

  // If LiveCaptions later tweaks that sentence again after another sentence precedes it, emit revise instead of duplicate
  now = 2600;
  pipeline.push(
    'Earlier sentence. We know there will be a lot of attention right now for the first surgery.'
  );
  now = 3600;
  const p4 = pipeline.push(
    'Earlier sentence. We know there will be a lot of attention right now for the first surgery. Next sentence begins'
  );
  assert.equal(p4.newlyCommitted.length, 0);
  assert.equal(p4.revisedSentences.length, 1);
  assert.equal(
    p4.revisedSentences[0].text,
    'We know there will be a lot of attention right now for the first surgery.'
  );
});

test('CaptionPipeline eliminates 1-3 word breathing-period fragments and prefix expansions from LiveCaptions', () => {
  let now = 1000;
  const committed = [];
  const revised = [];
  const collect = (res) => {
    if (!res) return;
    if (res.newlyCommitted) committed.push(...res.newlyCommitted);
    if (res.revisedSentences) revised.push(...res.revisedSentences);
  };

  const pipeline = new CaptionPipeline({ settleMs: 850, shortSettleMs: 1600, pauseMs: 1600, nowFn: () => now });

  // Simulate real LiveCaptions ASR breathing periods: "overnight." -> "just." -> "overnight just by him showing up we will." -> "...gradually increase the issues."
  collect(pipeline.push('Earlier topic. overnight.'));
  now = 1500;
  collect(pipeline.flushSettled()); // 500ms < 1600ms -> held!
  collect(pipeline.push('Earlier topic. just.')); // retracted in place -> held!
  now = 2000;
  collect(pipeline.flushSettled()); // 500ms < 1600ms -> held!
  collect(pipeline.push('Earlier topic. overnight just by him showing up we will.'));
  now = 2500;
  collect(pipeline.flushSettled()); // 500ms < 850ms -> held!
  collect(pipeline.push('Earlier topic. overnight just by him showing up we will gradually increase the issues.'));
  now = 3400;
  collect(pipeline.flushSettled()); // 900ms > 850ms -> settles once!

  // Now simulate "that." -> "that we." -> "that we solved until we can achieve a sort of symbiosis."
  now = 3800;
  collect(pipeline.push('Earlier topic. overnight just by him showing up we will gradually increase the issues. that.'));
  now = 4300;
  collect(pipeline.flushSettled()); // 500ms < 1600ms -> held!
  collect(pipeline.push('Earlier topic. overnight just by him showing up we will gradually increase the issues. that we.'));
  now = 4800;
  collect(pipeline.flushSettled()); // 500ms < 1600ms -> held!
  collect(pipeline.push('Earlier topic. overnight just by him showing up we will gradually increase the issues. that we solved until we can achieve a sort of symbiosis.'));
  now = 5700;
  collect(pipeline.flushSettled()); // 900ms > 850ms -> settles once!

  assert.equal(revised.length, 0);
  assert.deepEqual(committed, [
    'overnight just by him showing up we will gradually increase the issues.',
    'that we solved until we can achieve a sort of symbiosis.'
  ]);
});

test('splitAllSentences breaks on substantial comma clauses while preserving short interjections and numbers', () => {
  const res = splitAllSentences(
    'Well, that makes sense. We printed 1,000 samples, and then shipped them off.'
  );
  assert.deepEqual(res.completed, [
    'Well, that makes sense.',
    'We printed 1,000 samples,',
    'and then shipped them off.'
  ]);
  assert.equal(res.active, '');
});

test('CaptionPipeline suppresses interleaved exact and near-duplicate sentences across long history', () => {
  const committed = [];
  const revised = [];
  const collect = (res) => {
    if (!res) return;
    if (res.newlyCommitted) committed.push(...res.newlyCommitted);
    if (res.revisedSentences) revised.push(...res.revisedSentences);
  };

  const pipeline = new CaptionPipeline({ settleMs: 0, pauseMs: 0 });
  collect(pipeline.push('Seed old. We added the skull onto the proxy. Trailing'));
  collect(pipeline.push('We added the skull onto the proxy. Custom hydro shell ready. Trailing'));
  collect(pipeline.push('Custom hydro shell ready. We poured a sample now. Trailing'));
  collect(pipeline.push('We poured a sample now. The whole assembly goes inside the head. Trailing'));
  // Simulate LiveCaptions re-surfacing earlier sentence A and near-duplicate A' interleaved after B and C
  collect(pipeline.push('We poured a sample now. The whole assembly goes inside the head. We added the skull onto the proxy. Trailing'));
  collect(pipeline.push('The whole assembly goes inside the head. We added the skull to the proxy. Trailing'));
  collect(pipeline.push('Custom hydro shell ready. Trailing'));

  assert.equal(revised.length, 0);
  assert.deepEqual(committed, [
    'We added the skull onto the proxy.',
    'Custom hydro shell ready.',
    'We poured a sample now.',
    'The whole assembly goes inside the head.'
  ]);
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
