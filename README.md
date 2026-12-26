# Mentioned — AI Visibility Checker MVP

Working name only; check domain and trademark before public launch.

## What is built

A deliberately lean, money-first v1:

- Landing page built around one painful question: “Are AI answers recommending you or your competitor?”
- Free checker: 6 unbranded buyer prompts × ChatGPT, Claude and Gemini = 18 answers.
- Live mode through one OpenRouter key with native web search, pinned models and provider fallbacks disabled.
- Clearly labelled demo mode when no API key is present, so the funnel can be reviewed without spend.
- Mention rate, citation rate, 0–100 visibility score, cited sources, competitor mentions, prioritised fixes and every raw answer.
- Email capture plus optional lead webhook for Make/Zapier/CRM.
- Stripe Payment Link CTAs for £29/month founding tracking and a £49 one-off deep report.
- Cache per business/category/location for 24 hours, honeypot, per-IP/email limits and a daily live-check cap.
- No database, auth, dashboard, Search Console OAuth or MCP in v1. Those wait for paying customers.

## Run locally

```bash
npm test
npm start
# http://localhost:3000
```

Without `OPENROUTER_API_KEY`, reports are demo data and say so. For live checks, copy `.env.example` values into your hosting environment. Never commit the key.

## Deploy in under an hour

1. Create an OpenRouter account, add a small credit balance, set a hard spend alert, and verify the three pinned model IDs still exist.
2. Create two Stripe Payment Links:
   - Founding weekly tracking: £29/month subscription.
   - Deep report: £49 one-off.
   Collect business name, website, category, town and email in Stripe custom fields.
3. Deploy to Cloudflare Workers:
   - In the Cloudflare dashboard open Workers & Pages, choose Create application, then GitHub, and pick this repository.
   - Name the Worker `ai-visibility-checker` (it must match `wrangler.jsonc`), leave the build command empty and keep the deploy command `npx wrangler deploy`.
   - After the first deploy, add the variables from `.env.example` under the Worker's Settings, Variables and Secrets. Add `OPENROUTER_API_KEY` as a Secret. These are runtime variables, not build variables.
   - Every push to `main` then redeploys. `npm run dev:cloudflare` runs the same Worker locally.
4. Point a domain at it, set `SITE_URL`, and run one live check on Oratos and one on RealRank. Inspect raw answers and citations before sharing publicly.
5. Set `LEAD_WEBHOOK_URL` to a Make/Zapier/CRM webhook so every checker lead is saved and followed up. Without it, leads are not persisted.
6. Add privacy/terms pages and a contact email before taking payment. Confirm VAT/tax treatment for Stripe and API providers.

## Fulfilment before automation

Do not build accounts yet.

- £49 report: run an expanded manual check (20 prompts × 4 engines), add competitor/source analysis and a 30-day fix plan, deliver as a clean PDF/email within 48 hours.
- £29/month: repeat weekly, send a short email report with score change, competitor movement, new/lost citations and one fix. A spreadsheet plus this engine is enough for the first 10 customers.
- Automate scheduling, accounts and Search Console only after 10 paying customers or clear retention.

## Unit economics guardrails

Research estimate: a 10-prompt × 3-engine free check was about $0.33; this v1 uses 6 × 3 to cut cost. Weekly 20 × 4 tracking was estimated around $3.80/customer/month on cheap tiers. Treat both as estimates and read actual OpenRouter usage after the first 20 checks.

Rules:

- Weekly, never daily, at £29.
- Cheap model tiers only; pin models and disable fallbacks.
- Keep `MAX_LIVE_CHECKS_DAY` low until conversion is known.
- Add Cloudflare Turnstile and durable rate limiting (built in on Cloudflare; Upstash/KV elsewhere) before paid ads or a viral launch.
- If free-check cost exceeds £0.50 or checker→paid conversion is under 2% after 200 qualified checks, tighten the free tier or charge for the full report.

## 14-day launch plan

Days 1–2: deploy, live-test, create Stripe links, privacy/terms, lead webhook.
Days 3–5: run checks for 30 local businesses with visible competitors. Send each owner their score, one raw answer naming a rival, and the free-check link. Do not mass-spam; personalise every message.
Days 6–8: post the Oratos and RealRank results publicly, including methodology and what you fixed. Share in indie/local business communities where self-promotion is allowed.
Days 9–11: offer 10 founding places at £29/month and five £49 reports. Follow up every checker lead within one working day.
Days 12–14: publish one anonymised before/after or competitor teardown with permission. Decide from payments, not compliments.

Pass: 10 paying customers, or at least 3 paid reports plus 5% checker→paid conversion.
Kill/rethink: fewer than 3 payments after 200 qualified checks and 30 personalised outreaches.

## Product rules

- Discovery prompts must not name the customer.
- Show raw answers and methodology with every score.
- Never claim API samples are exactly what every consumer sees.
- Never guarantee mentions, citations, rankings or revenue.
- Do not scrape consumer AI websites; use official APIs/aggregators.
