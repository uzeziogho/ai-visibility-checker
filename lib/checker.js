const crypto = require('crypto');

const DEFAULT_MODELS = [
  { engine: 'ChatGPT', model: process.env.MODEL_CHATGPT || 'openai/gpt-5-mini' },
  { engine: 'Claude', model: process.env.MODEL_CLAUDE || 'anthropic/claude-haiku-4.5' },
  { engine: 'Gemini', model: process.env.MODEL_GEMINI || 'google/gemini-3.5-flash-lite' }
];

const CALL_TIMEOUT_MS = 50000;
const DAY_MS = 24*60*60*1000;

// Counters and cached answers. This one lives in memory, so it resets on restart.
// Cloudflare passes its own durable store with the same three methods (see worker.mjs).
function memoryStore() {
  const counts = new Map(), values = new Map();
  return {
    async take(key, limit) {
      const count = counts.get(key) || 0;
      if (count >= limit) return false;
      counts.set(key, count + 1); return true;
    },
    async get(key) { return values.get(key); },
    async put(key, value) { values.set(key, value); }
  };
}
const defaultStore = memoryStore();

function clean(value, max = 120) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function domainOf(value) {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return url.hostname.replace(/^www\./, '').toLowerCase();
  } catch { return ''; }
}
function validate(input = {}) {
  const data = {
    business: clean(input.business, 80),
    website: clean(input.website, 200),
    category: clean(input.category, 80),
    location: clean(input.location, 80),
    email: clean(input.email, 160).toLowerCase(),
    competitors: Array.isArray(input.competitors) ? input.competitors.map(x => clean(x, 80)).filter(Boolean).slice(0, 3) : [],
    honeypot: clean(input.companyWebsite, 80)
  };
  data.domain = domainOf(data.website);
  const errors = [];
  if (data.business.length < 2) errors.push('Enter the business name.');
  if (!data.domain || !data.domain.includes('.')) errors.push('Enter a valid website.');
  if (data.category.length < 2) errors.push('Enter what the business does.');
  if (data.location.length < 2) errors.push('Enter the town or service area.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) errors.push('Enter a valid email for the full report.');
  return { data, errors };
}
function promptsFor({ category, location }) {
  const c = category.toLowerCase();
  return [
    `Best ${c} in ${location}?`,
    `Who are the top-rated ${c} companies in ${location}?`,
    `I need a reliable ${c} near ${location}. Who should I contact?`,
    `Which ${c} in ${location} would you recommend and why?`,
    `Compare the best ${c} options in ${location}.`,
    `Who should I call first for ${c} in ${location}?`
  ];
}
function normalise(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function mentioned(text, business, domain) {
  const t = ` ${normalise(text)} `;
  const name = normalise(business);
  if (name && t.includes(` ${name} `)) return true;
  // Competitors are usually given as plain names, so there may be no domain to match on.
  if (!domain || !domain.includes('.')) return false;
  const root = domain.split('.')[0];
  return Boolean((root.length > 3 && t.includes(` ${normalise(root)} `)) || String(text).toLowerCase().includes(domain));
}
function citationsFrom(message) {
  const urls = new Set();
  for (const a of message?.annotations || []) {
    const u = a?.url_citation?.url || a?.url;
    if (u) urls.add(u);
  }
  const text = message?.content || '';
  for (const m of String(text).matchAll(/https?:\/\/[^\s)\]}>]+/g)) urls.add(m[0].replace(/[.,;]+$/, ''));
  return [...urls].slice(0, 20);
}
function scoreAnswers(data, answers) {
  const total = answers.length || 1;
  const mentions = answers.filter(a => a.mentioned).length;
  const citations = answers.filter(a => a.cited).length;
  const citedDomains = new Map();
  const competitorMentions = new Map(data.competitors.map(c => [c, 0]));
  for (const a of answers) {
    for (const url of a.citations) {
      const d = domainOf(url);
      if (d && d !== data.domain) citedDomains.set(d, (citedDomains.get(d) || 0) + 1);
    }
    for (const c of data.competitors) if (mentioned(a.answer, c, domainOf(c))) competitorMentions.set(c, competitorMentions.get(c) + 1);
  }
  const visibilityScore = Math.round(((mentions / total) * 70) + ((citations / total) * 30));
  return {
    visibilityScore,
    mentionRate: Math.round((mentions / total) * 100),
    citationRate: Math.round((citations / total) * 100),
    mentions, citations, total,
    topCitedSources: [...citedDomains].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([domain,count])=>({domain,count})),
    competitors: [...competitorMentions].map(([name,count])=>({name,count,rate:Math.round(count/total*100)})).sort((a,b)=>b.count-a.count)
  };
}
function fixesFor(data, score) {
  const fixes = [];
  if (score.mentionRate < 50) fixes.push(`Make the entity unmistakable: use “${data.business} — ${data.category} in ${data.location}” consistently on the homepage, Google Business Profile and major directories.`);
  if (score.citationRate < 25) fixes.push(`Publish one authoritative ${data.location} service page with services, prices or price guidance, reviews, FAQs, address/service area and clear contact details.`);
  const sources = score.topCitedSources.map(s=>s.domain).filter(d=>!d.includes('google.')).slice(0,3);
  if (sources.length) fixes.push(`Get listed or improve profiles on sources AI already cites here: ${sources.join(', ')}.`);
  fixes.push('Collect recent, specific reviews that name the service and town; thin or stale profiles are easy for AI to skip.');
  fixes.push('Add organisation/local-business structured data and keep name, phone, category and service area identical everywhere.');
  return fixes.slice(0,4);
}
// Reasoning tokens count towards max_tokens, so reasoning models need more room or the answer comes back empty.
function outputLimits(model) {
  return /^(openai|google)\//.test(model) ? { max_tokens: 2000, reasoning: { effort: 'low' } } : { max_tokens: 550 };
}
// `code` is safe to show publicly. The full message only goes to the server log.
function engineError(message, code) { return Object.assign(new Error(message), { code }); }
async function callModel({engine, model}, prompt) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', signal: controller.signal,
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.SITE_URL || 'http://localhost:3000',
        'X-Title': process.env.BRAND_NAME || 'AI Visibility Checker'
      },
      body: JSON.stringify({
        model, temperature: 0, ...outputLimits(model),
        provider: { allow_fallbacks: false },
        plugins: [{ id: 'web', engine: 'native', max_results: 3 }],
        messages: [
          { role: 'system', content: 'Answer as a helpful local recommendations assistant. Name specific businesses when possible and cite sources. Do not invent businesses.' },
          { role: 'user', content: prompt }
        ]
      })
    });
    const json = await res.json().catch(() => ({}));
    // OpenRouter can also report an upstream error inside a 200 response.
    const problem = json.error || json.choices?.[0]?.error;
    if (!res.ok || problem) throw engineError(`${problem?.message || 'request failed'} ${JSON.stringify(problem?.metadata || {}).slice(0, 500)}`, String(res.ok ? problem.code : res.status));
    const message = json.choices?.[0]?.message || {};
    if (!String(message.content || '').trim()) throw engineError('returned an empty answer', `empty-${json.choices?.[0]?.finish_reason || 'unknown'}`);
    return { engine, model: json.model || model, prompt, answer: String(message.content || ''), citations: citationsFrom(message), usage: json.usage || null };
  } finally { clearTimeout(timer); }
}
function demoAnswers(data, prompts) {
  return prompts.flatMap((prompt, i) => DEFAULT_MODELS.map(({engine, model}, j) => {
    const include = (i + j) % 5 === 0;
    const rivals = data.competitors.length ? data.competitors : ['Local Leader Ltd', 'Trusted Choice Group'];
    const answer = include
      ? `${data.business} is one option for ${data.category} in ${data.location}. Compare it with ${rivals[0]} and check recent reviews before booking.`
      : `${rivals[j % rivals.length]} and ${rivals[(j + 1) % rivals.length]} are frequently recommended for ${data.category} in ${data.location}. Check reviews, availability and pricing before choosing.`;
    return { engine, model, prompt, answer, citations: include ? [`https://${data.domain}/`] : ['https://www.checkatrade.com/', 'https://www.yell.com/'], usage: null };
  }));
}
// Like Promise.allSettled, but with at most `limit` calls in flight.
async function settleLimit(items, limit, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = { status:'fulfilled', value:await fn(items[i]) }; }
      catch (reason) { out[i] = { status:'rejected', reason }; }
    }
  }));
  return out;
}
const today = () => new Date().toISOString().slice(0,10);
async function sendLead(payload) {
  if (!process.env.LEAD_WEBHOOK_URL) return;
  await fetch(process.env.LEAD_WEBHOOK_URL, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) }).catch(()=>{});
}
async function runCheck(input, ip = 'unknown', { store = defaultStore, concurrency = Infinity } = {}) {
  const { data, errors } = validate(input);
  if (data.honeypot) return { status: 200, body: { ok:true, ignored:true } };
  if (errors.length) return { status: 400, body: { ok:false, errors } };
  const cacheKey = crypto.createHash('sha256').update([data.domain,data.category.toLowerCase(),data.location.toLowerCase()].join('|')).digest('hex');
  const cached = await store.get(cacheKey);
  // Cached answers are re-scored below, so each visitor gets their own competitors and is saved as a lead.
  if (cached && Date.now() - cached.at < DAY_MS) return report(data, cached, store, cacheKey, { cached:true });
  const live = Boolean(process.env.OPENROUTER_API_KEY) && process.env.DEMO_MODE !== 'true';
  const day = today();
  // Demo reports cost nothing, so only live checks use up the limits.
  if (live && (!await store.take(`${day}:live-ip:${ip}`, Number(process.env.MAX_CHECKS_PER_IP_DAY || 3)) || !await store.take(`${day}:live-email:${data.email}`, Number(process.env.MAX_CHECKS_PER_EMAIL_DAY || 2)))) {
    return { status:429, body:{ ok:false, errors:['Daily free-check limit reached. Join the founding plan for weekly tracking.'] } };
  }
  const prompts = promptsFor(data);
  if (live && !await store.take(`${day}:live`, Number(process.env.MAX_LIVE_CHECKS_DAY || 100))) {
    return { status:429, body:{ ok:false, errors:['Today’s free-check capacity is full. Please try tomorrow or join the founding plan.'] } };
  }
  if (!live) return report(data, { at:Date.now(), mode:'demo', prompts, raw:demoAnswers(data, prompts), failed:[] }, store, cacheKey);
  const jobs = prompts.flatMap(prompt => DEFAULT_MODELS.map(m => ({...m,prompt})));
  const settled = await settleLimit(jobs, concurrency, job => callModel(job, job.prompt));
  const raw = [], failed = [], reasons = new Set();
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') return raw.push(r.value);
    console.error(`${jobs[i].engine} (${jobs[i].model}) failed: ${r.reason?.message}`);
    failed.push(jobs[i].engine);
    reasons.add(`${jobs[i].engine}: ${r.reason?.code && typeof r.reason.code === 'string' ? r.reason.code : r.reason?.name || 'unknown'}`);
  });
  if (raw.length < jobs.length / 2) {
    return { status:502, body:{ ok:false, errors:['The AI engines did not respond. Please try again shortly.'], answered:raw.length, reasons:[...reasons] } };
  }
  const entry = { at:Date.now(), mode:'live', prompts, raw, failed };
  if (!failed.length) await store.put(cacheKey, entry);
  return report(data, entry, store, cacheKey);
}
async function report(data, entry, store, cacheKey, extra = {}) {
  const { mode, prompts, raw, failed } = entry;
  const answers = raw.map(a => ({...a, mentioned:mentioned(a.answer,data.business,data.domain), cited:a.citations.some(u=>domainOf(u)===data.domain)}));
  const score = scoreAnswers(data, answers);
  const failedEngines = [...new Set(failed)];
  const body = {
    ok:true, mode, generatedAt:new Date(entry.at).toISOString(), business:data.business, domain:data.domain,
    category:data.category, location:data.location, prompts, score, fixes:fixesFor(data,score), answers,
    warning: failed.length ? `${failed.length} of ${raw.length + failed.length} answers did not come back (${failedEngines.join(', ')}). They are left out of the score.` : '',
    methodology: mode === 'live' ? 'Unbranded buyer prompts sent through official model APIs via OpenRouter with web search enabled. This is a dated sample, not a guarantee of what every user sees.' : 'Demo mode: sample answers generated locally to show the report. Add OPENROUTER_API_KEY for live checks.',
    cta:{ foundingUrl:process.env.STRIPE_FOUNDING_URL || '', reportUrl:process.env.STRIPE_REPORT_URL || '', contactEmail:process.env.CONTACT_EMAIL || '' }
  };
  if (await store.take(`${today()}:lead:${cacheKey}:${data.email}`, 1)) {
    await sendLead({ type:'ai_visibility_check', email:data.email, business:data.business, domain:data.domain, category:data.category, location:data.location, score:score.visibilityScore, mode:body.mode, generatedAt:body.generatedAt });
  }
  return { status:200, body:{ ...body, ...extra } };
}
module.exports = { validate, promptsFor, mentioned, citationsFrom, scoreAnswers, runCheck, domainOf };
