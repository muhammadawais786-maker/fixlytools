// Fixlytools - Cloudflare Worker.
// Static files are served by Workers Static Assets. Only /api/* runs this code (see wrangler.jsonc).
// /api/translate sends text to Google Cloud Translation (only if the secret GOOGLE_TRANSLATE_KEY is set) or to Cloudflare Workers AI (binding "AI"), only to translate it.
// Workers AI pairs that do not include English are translated in two steps (source -> English -> target), which is more accurate. Nothing is stored or logged.

const MODEL = '@cf/meta/m2m100-1.2b';
// Arabic and Urdu: the small m2m100 model is weak, so a large language model translates these pairs directly (no English middle step).
const LLMS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/google/gemma-3-12b-it', '@cf/mistralai/mistral-small-3.1-24b-instruct', '@cf/meta/llama-3.1-8b-instruct'];
const LLM_LANGS = ['ar', 'ur'];
const NAMES = { ar: 'Arabic', ur: 'Urdu', en: 'English', hi: 'Hindi', fa: 'Persian', ps: 'Pashto', pa: 'Punjabi', bn: 'Bengali', tr: 'Turkish', fr: 'French', de: 'German', es: 'Spanish', it: 'Italian', pt: 'Portuguese', ru: 'Russian', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', id: 'Indonesian', ms: 'Malay', nl: 'Dutch', pl: 'Polish', uk: 'Ukrainian', sv: 'Swedish', el: 'Greek', he: 'Hebrew', th: 'Thai', vi: 'Vietnamese', sw: 'Swahili', ta: 'Tamil', te: 'Telugu', mr: 'Marathi', gu: 'Gujarati', ne: 'Nepali' };
const MAX_CHARS = 2000;
const LANG = /^[a-z]{2,3}$/;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function ai(env, text, source, target) {
  const out = await env.AI.run(MODEL, { text: text, source_lang: source, target_lang: target });
  const t = out && (out.translated_text || (out.response && out.response.translated_text) || out.translation);
  return t && typeof t === 'string' ? t : '';
}

const SCRIPT = /[\u0600-\u06FF]/;
function pick(out) {
  if (!out) return '';
  if (typeof out === 'string') return out;
  if (typeof out.response === 'string') return out.response;
  if (out.result && typeof out.result.response === 'string') return out.result.response;
  const c = out.choices && out.choices[0];
  if (c && c.message && typeof c.message.content === 'string') return c.message.content;
  return '';
}

// Tries several language models in turn; returns { text, model, errors }.
async function llm(env, text, source, target) {
  const from = NAMES[source] || source, to = NAMES[target] || target;
  const sys = 'You are a professional human translator. Translate the user text from ' + from + ' to ' + to + '. ' +
    'Reply with the translation only: no quotes, no notes, no explanation, no transliteration. Keep line breaks, numbers, names and punctuation. ' +
    'Use natural, grammatically correct, standard language like an educated native speaker. Translate the meaning of the whole sentence, not word by word. ' +
    (target === 'ar' ? 'Write Modern Standard Arabic with correct spelling; use the standard Arabic forms of greetings and religious phrases (for example: السلام عليكم، كيف حالك؟). ' : '') +
    (target === 'ur' ? 'Write natural, polite Urdu in Urdu script, not Hindi (for example: "How are you?" is "آپ کیسے ہیں؟"). ' : '');
  const errors = [];
  for (let i = 0; i < LLMS.length; i++) {
    const m = LLMS[i];
    try {
      const messages = m.indexOf('gemma') >= 0
        ? [{ role: 'user', content: sys + '\n\nText to translate:\n' + text }]
        : [{ role: 'system', content: sys }, { role: 'user', content: text }];
      const out = await env.AI.run(m, { messages: messages, temperature: 0, max_tokens: 1800 });
      let t = pick(out).trim().replace(/^["'«“]+|["'»”]+$/g, '').trim();
      if (!t) { errors.push(m.split('/').pop() + ': empty'); continue; }
      if ((target === 'ur' || target === 'ar') && !SCRIPT.test(t)) { errors.push(m.split('/').pop() + ': wrong script'); continue; }
      return { text: t, model: m.split('/').pop(), errors: errors };
    } catch (e) {
      errors.push(m.split('/').pop() + ': ' + String(e && e.message || e).slice(0, 140));
    }
  }
  return { text: '', model: '', errors: errors };
}

async function google(text, source, target, key) {
  const r = await fetch('https://translation.googleapis.com/language/translate/v2?key=' + encodeURIComponent(key), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: text, source: source, target: target, format: 'text' })
  });
  if (!r.ok) throw new Error('google ' + r.status);
  const d = await r.json();
  const t = d && d.data && d.data.translations && d.data.translations[0] && d.data.translations[0].translatedText;
  return typeof t === 'string' ? t : '';
}

async function translate(request, env) {
  // only our own pages may call this endpoint
  const origin = request.headers.get('Origin');
  if (origin) {
    try { if (new URL(origin).host !== new URL(request.url).host) return json({ error: 'forbidden' }, 403); }
    catch (e) { return json({ error: 'forbidden' }, 403); }
  }
  if (!env || (!env.AI && !env.GOOGLE_TRANSLATE_KEY)) return json({ error: 'not_configured' }, 503);

  let data;
  try { data = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const text = data && typeof data.text === 'string' ? data.text : '';
  const source = data && typeof data.source === 'string' ? data.source.toLowerCase() : '';
  const target = data && typeof data.target === 'string' ? data.target.toLowerCase() : '';
  if (!text.trim() || text.length > MAX_CHARS) return json({ error: 'bad_text' }, 400);
  if (!LANG.test(source) || !LANG.test(target) || source === target) return json({ error: 'bad_language' }, 400);

  try {
    if (env.GOOGLE_TRANSLATE_KEY) {
      try {
        const g = await google(text, source, target, env.GOOGLE_TRANSLATE_KEY);
        if (g) return json({ translation: g, engine: 'google' });
      } catch (e) { /* fall back to Workers AI */ }
    }
    if (!env.AI) return json({ error: 'upstream' }, 502);
    let t = '', engine = 'cloudflare', model = '', note = '';
    if (LLM_LANGS.indexOf(source) >= 0 || LLM_LANGS.indexOf(target) >= 0) {
      const r = await llm(env, text, source, target);
      t = r.text; model = r.model; note = r.errors.join(' | ');
      engine = 'cloudflare-llm';
    }
    if (t) {
      // done by the language model
    } else if (source !== 'en' && target !== 'en') {
      engine = 'cloudflare-pivot';
      const mid = await ai(env, text, source, 'en');
      t = await ai(env, mid, 'en', target);
    } else {
      engine = 'cloudflare';
      t = await ai(env, text, source, target);
    }
    if (!t) return json({ error: 'empty' }, 502);
    return json({ translation: t, engine: t && model ? 'cloudflare-llm' : engine, model: model, note: note });
  } catch (e) {
    return json({ error: 'upstream' }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/translate') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
      return translate(request, env);
    }
    if (url.pathname.indexOf('/api/') === 0) return json({ error: 'not_found' }, 404);
    return env.ASSETS.fetch(request);
  }
};
