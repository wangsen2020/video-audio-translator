const test = require('node:test');
const assert = require('node:assert/strict');
const { TranslationService } = require('../src/core/translator');

test('TranslationService auto mode tries Google first, falls back to Edge with cooldown, and caches results', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('translate.googleapis.com')) {
      return { ok: false, status: 503, text: async () => '' };
    }
    if (url.includes('edge.microsoft.com')) {
      return { ok: true, status: 200, text: async () => 'jwt-token' };
    }
    if (url.includes('api-edge.cognitive.microsofttranslator.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ translations: [{ text: '你好世界' }] }]
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const svc = new TranslationService({ fetchImpl, throttleMs: 0 });
  const first = await svc.translateDirect('Hello world', { provider: 'auto', targetLang: 'zh-Hans' });
  assert.equal(first.text, '你好世界');
  assert.equal(first.providerUsed, 'edge');
  assert.equal(first.cached, false);

  // Next uncached request should skip Google immediately because Google is cooling down
  const googleCountBefore = calls.filter((u) => u.includes('translate.googleapis.com')).length;
  const second = await svc.translateDirect('Good morning', { provider: 'auto', targetLang: 'zh-Hans' });
  assert.equal(second.providerUsed, 'edge');
  const googleCountAfter = calls.filter((u) => u.includes('translate.googleapis.com')).length;
  assert.equal(googleCountAfter, googleCountBefore);

  // Cached hit makes 0 network calls
  const totalBeforeCache = calls.length;
  const cached = await svc.translateDirect('Hello world', { provider: 'auto', targetLang: 'zh-Hans' });
  assert.equal(cached.text, '你好世界');
  assert.equal(cached.cached, true);
  assert.equal(calls.length, totalBeforeCache);
});

test('TranslationService supports DeepL free endpoint and OpenAI custom prompt', async () => {
  let lastRequest = null;
  const fetchImpl = async (url, init) => {
    lastRequest = { url, init, body: JSON.parse(init.body) };
    if (url.includes('api-free.deepl.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ translations: [{ text: '深度学习测试' }] })
      };
    }
    if (url.includes('/chat/completions')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: '定制译文' } }] })
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const svc = new TranslationService({ fetchImpl, throttleMs: 0 });
  const deeplRes = await svc.translateDirect('Deep learning test', {
    provider: 'deepl',
    targetLang: 'zh-Hans',
    deeplApiKey: 'test-key:fx'
  });
  assert.equal(deeplRes.text, '深度学习测试');
  assert.equal(lastRequest.url, 'https://api-free.deepl.com/v2/translate');
  assert.equal(lastRequest.body.target_lang, 'ZH-HANS');

  const openaiRes = await svc.translateDirect('Custom prompt test', {
    provider: 'openai',
    targetLang: 'zh-Hans',
    openaiBaseUrl: 'http://127.0.0.1:11434/v1',
    openaiModel: 'qwen2.5:7b',
    openaiPrompt: 'Translate concisely.'
  });
  assert.equal(openaiRes.text, '定制译文');
  assert.ok(lastRequest.body.messages[0].content.includes('Translate concisely.'));
});

test('TranslationService streams updates without debounce starvation and drains final utterance', async () => {
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams.get('q');
    await new Promise((r) => setTimeout(r, 120));
    return {
      ok: true,
      status: 200,
      json: async () => [[[`译:${q}`, q, null, null, 10]]]
    };
  };

  const svc = new TranslationService({ fetchImpl, throttleMs: 80 });
  const delivered = [];
  const words = ['Hello', 'everyone', 'welcome', 'to', 'this', 'live', 'stream', 'today'];
  let phrase = '';

  for (const w of words) {
    phrase = phrase ? `${phrase} ${w}` : w;
    svc.scheduleTranslate(phrase, { provider: 'google', targetLang: 'zh-Hans' }, false, (res) => {
      delivered.push(res);
    });
    await new Promise((r) => setTimeout(r, 50));
  }

  await new Promise((r) => setTimeout(r, 400));

  assert.ok(delivered.length >= 2, `Expected >=2 intermediate+final deliveries, got ${delivered.length}`);
  assert.equal(delivered[delivered.length - 1].sourceText, phrase);
  assert.equal(delivered[delivered.length - 1].text, `译:${phrase}`);
});

test('TranslationService drops stale out-of-order responses via monotonic seqId', async () => {
  const resolvers = [];
  const fetchImpl = async (url) => {
    if (url.includes('edge.microsoft.com')) {
      return { ok: true, status: 200, text: async () => 'jwt-token' };
    }
    return new Promise((resolve) => {
      resolvers.push(resolve);
    });
  };

  const svc = new TranslationService({ fetchImpl, throttleMs: 0 });
  const received = [];

  // Dispatch first request (goes inFlight), then directly test _dispatchTask monotonicity for out-of-order arrivals
  const t1 = {
    seqId: 1,
    text: 'first',
    translatorConfig: { provider: 'edge', targetLang: 'zh-Hans' },
    onResult: (r) => received.push(r)
  };
  const t2 = {
    seqId: 2,
    text: 'second',
    translatorConfig: { provider: 'edge', targetLang: 'zh-Hans' },
    onResult: (r) => received.push(r)
  };

  svc._dispatchTask(t1);
  await new Promise((r) => setTimeout(r, 15));
  svc._dispatchTask(t2);
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(resolvers.length, 2);
  resolvers[1]({
    ok: true,
    status: 200,
    json: async () => [{ translations: [{ text: '第二句' }] }]
  });
  await new Promise((r) => setTimeout(r, 15));

  resolvers[0]({
    ok: true,
    status: 200,
    json: async () => [{ translations: [{ text: '第一句' }] }]
  });
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(received.length, 1);
  assert.equal(received[0].text, '第二句');
});
