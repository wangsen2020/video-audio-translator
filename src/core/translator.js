const { DEFAULT_OPENAI_PROMPT } = require('./config-store');

function mapGoogleTargetLang(targetLang) {
  const lower = String(targetLang || 'zh-Hans').toLowerCase();
  if (lower === 'zh-hans' || lower === 'zh-cn' || lower === 'zh') return 'zh-CN';
  if (lower === 'zh-hant' || lower === 'zh-tw') return 'zh-TW';
  return targetLang || 'zh-CN';
}

function mapDeepLTargetLang(targetLang) {
  const lower = String(targetLang || 'zh-Hans').toLowerCase();
  if (lower === 'zh-hans' || lower === 'zh-cn' || lower === 'zh') return 'ZH-HANS';
  if (lower === 'zh-hant' || lower === 'zh-tw') return 'ZH-HANT';
  if (lower.startsWith('en')) return 'EN';
  if (lower.startsWith('ja')) return 'JA';
  if (lower.startsWith('ko')) return 'KO';
  return String(targetLang || 'ZH-HANS').toUpperCase();
}

function languageDisplayName(targetLang) {
  const lower = String(targetLang || 'zh-Hans').toLowerCase();
  if (lower === 'zh-hans' || lower === 'zh-cn' || lower === 'zh') return 'Simplified Chinese';
  if (lower === 'zh-hant' || lower === 'zh-tw') return 'Traditional Chinese';
  if (lower.startsWith('ja')) return 'Japanese';
  if (lower.startsWith('ko')) return 'Korean';
  if (lower.startsWith('en')) return 'English';
  return targetLang || 'Simplified Chinese';
}

class LruCache {
  constructor(maxSize = 500) {
    this.maxSize = maxSize;
    this.map = new Map();
  }

  get(key) {
    if (!this.map.has(key)) return undefined;
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key, val) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      this.map.delete(oldestKey);
    }
    this.map.set(key, val);
  }

  clear() {
    this.map.clear();
  }
}

class EdgeTranslator {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.nowFn = options.nowFn || Date.now;
    this.token = '';
    this.tokenExpiresAt = 0;
  }

  async getToken() {
    const now = this.nowFn();
    if (this.token && now < this.tokenExpiresAt) {
      return this.token;
    }
    const res = await this.fetchImpl('https://edge.microsoft.com/translate/auth', {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    if (!res.ok) {
      throw new Error(`Edge auth HTTP ${res.status}`);
    }
    const jwt = (await res.text()).trim();
    if (!jwt) {
      throw new Error('Edge auth returned empty token');
    }
    this.token = jwt;
    this.tokenExpiresAt = now + 8 * 60 * 1000;
    return jwt;
  }

  async translate(text, targetLang) {
    const jwt = await this.getToken();
    const to = encodeURIComponent(targetLang || 'zh-Hans');
    const url = `https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=${to}&api-version=3.0&includeSentenceLength=true`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`
      },
      body: JSON.stringify([{ Text: text }])
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        this.token = '';
        this.tokenExpiresAt = 0;
      }
      throw new Error(`Edge translate HTTP ${res.status}`);
    }
    const data = await res.json();
    const translated = data && data[0] && data[0].translations && data[0].translations[0] && data[0].translations[0].text;
    if (!translated) {
      throw new Error('Edge translate returned empty result');
    }
    return translated.trim();
  }
}

class GoogleTranslator {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
  }

  async translate(text, targetLang) {
    const tl = encodeURIComponent(mapGoogleTargetLang(targetLang));
    const q = encodeURIComponent(text);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tl}&dt=t&q=${q}`;
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0'
      }
    });
    if (!res.ok) {
      throw new Error(`Google translate HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new Error('Google translate unexpected payload');
    }
    const combined = data[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('').trim();
    if (!combined) {
      throw new Error('Google translate returned empty result');
    }
    return combined;
  }
}

class OpenAITranslator {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
  }

  async translate(text, targetLang, cfg = {}) {
    const baseUrl = String(cfg.openaiBaseUrl || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');
    const model = cfg.openaiModel || 'qwen2.5:7b';
    const apiKey = cfg.openaiApiKey || '';
    const prompt = cfg.openaiPrompt || DEFAULT_OPENAI_PROMPT;
    const langLabel = languageDisplayName(targetLang);

    const headers = {
      'Content-Type': 'application/json'
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await this.fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content: `${prompt}\nTarget language: ${langLabel}.`
          },
          {
            role: 'user',
            content: text
          }
        ]
      })
    });
    if (!res.ok) {
      throw new Error(`OpenAI/Ollama HTTP ${res.status}`);
    }
    const data = await res.json();
    const content =
      data &&
      data.choices &&
      data.choices[0] &&
      data.choices[0].message &&
      data.choices[0].message.content;
    if (!content) {
      throw new Error('OpenAI/Ollama returned empty content');
    }
    return String(content).trim();
  }
}

class DeepLTranslator {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
  }

  async translate(text, targetLang, cfg = {}) {
    const apiKey = String(cfg.deeplApiKey || '').trim();
    if (!apiKey) {
      throw new Error('请先配置 DeepL API Key');
    }
    const endpoint = apiKey.endsWith(':fx')
      ? 'https://api-free.deepl.com/v2/translate'
      : 'https://api.deepl.com/v2/translate';

    const res = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `DeepL-Auth-Key ${apiKey}`
      },
      body: JSON.stringify({
        text: [text],
        target_lang: mapDeepLTargetLang(targetLang)
      })
    });
    if (!res.ok) {
      throw new Error(`DeepL HTTP ${res.status}`);
    }
    const data = await res.json();
    const translated = data && data.translations && data.translations[0] && data.translations[0].text;
    if (!translated) {
      throw new Error('DeepL returned empty result');
    }
    return String(translated).trim();
  }
}

class TranslationService {
  constructor(options = {}) {
    this.edge = new EdgeTranslator(options);
    this.google = new GoogleTranslator(options);
    this.openai = new OpenAITranslator(options);
    this.deepl = new DeepLTranslator(options);
    this.cache = new LruCache(options.maxCacheSize || 500);
    this.debounceMs = options.debounceMs !== undefined ? options.debounceMs : 280;
    this.latestSeqId = 0;
    this.debounceTimer = null;
  }

  buildCacheKey(text, cfg) {
    const provider = cfg.provider || 'auto';
    const targetLang = cfg.targetLang || 'zh-Hans';
    const extra =
      provider === 'openai'
        ? `${cfg.openaiBaseUrl || ''}|${cfg.openaiModel || ''}|${cfg.openaiPrompt || ''}`
        : provider === 'deepl'
          ? 'deepl'
          : '';
    return `${provider}::${targetLang}::${extra}::${text}`;
  }

  async translateDirect(text, translatorConfig = {}) {
    const clean = String(text || '').trim();
    if (!clean) return { text: '', providerUsed: 'none', cached: false };

    const cfg = translatorConfig || {};
    const key = this.buildCacheKey(clean, cfg);
    const cachedVal = this.cache.get(key);
    if (cachedVal) {
      return { text: cachedVal.text, providerUsed: cachedVal.providerUsed, cached: true };
    }

    const provider = cfg.provider || 'auto';
    const targetLang = cfg.targetLang || 'zh-Hans';
    let resultText = '';
    let providerUsed = provider;

    if (provider === 'edge') {
      resultText = await this.edge.translate(clean, targetLang);
      providerUsed = 'edge';
    } else if (provider === 'google') {
      resultText = await this.google.translate(clean, targetLang);
      providerUsed = 'google';
    } else if (provider === 'openai') {
      resultText = await this.openai.translate(clean, targetLang, cfg);
      providerUsed = 'openai';
    } else if (provider === 'deepl') {
      resultText = await this.deepl.translate(clean, targetLang, cfg);
      providerUsed = 'deepl';
    } else {
      // 'auto': Edge first, Google fallback
      try {
        resultText = await this.edge.translate(clean, targetLang);
        providerUsed = 'edge';
      } catch (edgeErr) {
        try {
          resultText = await this.google.translate(clean, targetLang);
          providerUsed = 'google';
        } catch (googleErr) {
          throw new Error(`Auto translate failed (Edge: ${edgeErr.message}; Google: ${googleErr.message})`);
        }
      }
    }

    this.cache.set(key, { text: resultText, providerUsed });
    return { text: resultText, providerUsed, cached: false };
  }

  scheduleTranslate(text, translatorConfig, immediate, onResult, onError) {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const seqId = ++this.latestSeqId;
    const run = async () => {
      try {
        const res = await this.translateDirect(text, translatorConfig);
        if (seqId !== this.latestSeqId) {
          return; // stale out-of-order response dropped
        }
        if (onResult) {
          onResult({ ...res, seqId, sourceText: text });
        }
      } catch (err) {
        if (seqId !== this.latestSeqId) return;
        if (onError) {
          onError(err, seqId);
        }
      }
    };

    if (immediate || this.debounceMs <= 0) {
      run();
    } else {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        run();
      }, this.debounceMs);
    }
    return seqId;
  }

  dispose() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}

module.exports = {
  EdgeTranslator,
  GoogleTranslator,
  OpenAITranslator,
  DeepLTranslator,
  TranslationService,
  LruCache,
  mapGoogleTargetLang,
  mapDeepLTargetLang
};
