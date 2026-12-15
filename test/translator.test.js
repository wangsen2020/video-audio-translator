const test = require('node:test');
const assert = require('node:assert/strict');
const { TranslationService } = require('../src/core/translator');

test('TranslationService auto mode falls back from Edge to Google and caches results', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('edge.microsoft.com')) {
      return { ok: false, status: 503, text: async () => '' };
    }
    if (url.includes('translate.googleapis.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => [[['你好世界', 'Hello world', null, null, 10]]]
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const svc = new TranslationService({ fetchImpl, debounceMs: 0 });
  const first = await svc.translateDirect('Hello world', { provider: 'auto', targetLang: 'zh-Hans' });
  assert.equal(first.text, '你好世界');
  assert.equal(first.providerUsed, 'google');
  assert.equal(first.cached, false);

  const countBeforeCache = calls.length;
  const second = await svc.translateDirect('Hello world', { provider: 'auto', targetLang: 'zh-Hans' });
  assert.equal(second.text, '你好世界');
  assert.equal(second.cached, true);
  assert.equal(calls.length, countBeforeCache);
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

  const svc = new TranslationService({ fetchImpl, debounceMs: 0 });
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

  const svc = new TranslationService({ fetchImpl, debounceMs: 0 });
  const received = [];

  svc.scheduleTranslate('first', { provider: 'edge', targetLang: 'zh-Hans' }, true, (r) => received.push(r));
  await new Promise((r) => setTimeout(r, 15));
  svc.scheduleTranslate('second', { provider: 'edge', targetLang: 'zh-Hans' }, true, (r) => received.push(r));
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(resolvers.length, 2);
  // Resolve second first, then first later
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
