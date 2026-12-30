# Vicugna: AI visibility checker

Working name only; check domain and trademark before public launch.

## What is built

Paid first: the page sells a £49 report (the audit), and the checker is the internal tool that produces it.

| Address | Purpose |
| --- | --- |
| `/` | Landing page for the £49 report and £29/month founding places |
| `/agencies`, `/firms`, `/indie` | The same offer written for agencies, local firms and online products. Pricing and method must match the home page (a test checks) |
| `/free` | Public free check: 3 questions to ChatGPT and Gemini, then a link to the £49 report |
| `/example` | Sample report with made-up answers, labelled as an example |
| `/buy/audit`, `/buy/founding` | Open a Dodo Payments checkout that asks for the business details, or go to `/closed` until it is set up |
| `/thanks`, `/terms` | Page after payment, and terms with refunds and cancellation |
| `/check` | Internal checker ("Team login" in the footer), locked until `CHECK_ACCESS_CODE` is set, then asks for it. "Save as PDF" makes the file to send |
| `/report#<id>` | A saved report, opened from its private link |
| `/customers` | Private list of customers, orders and reports, with a delete button. Same access code as `/check` |
| `/api/dodo` | Dodo Payments sends each payment, subscription and refund here |
| `/privacy` | Privacy notice |

- The free check uses only the free app calls (`treg-app-free`) and pays the app price instead (about $0.01 a check) only when `FREE_CHECK_MAY_PAY` is `true`. On 30 December 2026 Treg refused every free call from the live site while the team still had free calls left elsewhere. Its one small cost is the OpenRouter call that lists names. It runs at most `FREE_CHECKS_DAY` times a day (5) and 3 times per visitor, and the same trade and town reuse a day-old answer. It shares the free calls with full checks: five free checks leave enough for two full ones. A visitor can add an email to get a private link to the result; without one nothing is saved.
- A product with no town is checked with “online” as its town. The questions and fixes then leave the place out. `/free?for=product` fills that in.
- Each full check sends 6 unbranded customer questions to ChatGPT, Claude and Gemini (18 answers). Each question tries these in order, and the answer's `via` in the API reply says which one was used:
  1. `treg-app-free`: the ChatGPT or Gemini app, through Treg and cloro. Each app has 30 free calls a day, reset at 00:00 UTC, and both share 50 an hour. That is five checks a day, four in one hour.
  2. `treg-app`: the same tool for about $0.002 a call, only when Treg says the free calls are used up.
  3. `treg`: the AI's official API with web search on, through Treg and DataForSEO. Claude starts here, because it has no app tool.
  4. `openrouter`: the same API model through OpenRouter.
- One more small OpenRouter call lists the businesses named in the answers. Treg can't do this one, because its AI tools take 500 characters at most. Counts always come from the answers themselves, so an invented name cannot appear.
- Name matching ignores Ltd, punctuation and "&", and accepts a short name ("Oratos" for "Oratos Digital") when the answers use it as a business name.
- Without either key, `/check` shows demo reports that say so.
- Answers are cached for 24 hours. There is a daily cap on live checks.
- Customers, orders and reports are kept in `CustomerStore`, a durable object with its own SQLite database in the EU, so deploying needs no extra setup. `lib/records.js` holds the tables and every query. Every `/check` report is saved; a free one only when the visitor asks for the email. Each night, reports older than 90 days are deleted, with their customer, unless that customer has ordered. The privacy page promises this, so change both together.
- When the same questions are asked again for the same customer, the new report shows the last score.
- `lib/dodo.js` checks Dodo's signature and saves orders. `lib/email.js` sends the report link through Resend.
- `lib/checker.js` runs checks, `lib/routes.js` holds every route, and `public/report.js` draws every report. `worker.mjs` and `server.js` only connect them to Cloudflare and to local Node.

## Run locally

```bash
npm test
npm start
# http://localhost:3000
```

Without `TREG_TOKEN` or `OPENROUTER_API_KEY`, reports are demo data and say so. For live checks, copy `.env.example` values into your hosting environment. Never commit the keys.

## Deploy in under an hour

1. Add credit to a [Treg](https://treg.to) team and an OpenRouter account, set a hard spend alert on OpenRouter, and verify the three pinned model IDs still exist.
2. In Dodo Payments, create two products in GBP and an API key:
   - AI visibility report: £49 one-off. Its ID goes in `DODO_REPORT_PRODUCT_ID`.
   - Weekly report: £29/month subscription. Its ID goes in `DODO_WEEKLY_PRODUCT_ID`. Archive it after 10 sales, because the page promises that price to the first 10.
   The site adds the business name, website, trade and town questions to the checkout. On Cloudflare the two IDs and `DODO_MODE` are set in `wrangler.jsonc`. In `test` mode the buy buttons go to `/closed`, and only `/buy/audit?test=1` and `/buy/founding?test=1` open a test checkout. To go live, change the three values there and swap the key for a live one.
3. Deploy to Cloudflare Workers:
   - In the Cloudflare dashboard open Workers & Pages, choose Create application, then GitHub, and pick this repository.
   - Name the Worker `ai-visibility-checker` (it must match `wrangler.jsonc`), leave the build command empty and keep the deploy command `npx wrangler deploy`.
   - After the first deploy, add the variables from `.env.example` under the Worker's Settings, Variables and Secrets. Add `TREG_TOKEN`, `OPENROUTER_API_KEY`, `CHECK_ACCESS_CODE` and `DODO_PAYMENTS_API_KEY` as Secrets. These are runtime variables, not build variables.
   - Every push to `main` then redeploys. `npm run dev:cloudflare` runs the same Worker locally.
   - To save orders: in Dodo, add a webhook to `https://<site>/api/dodo` for the payment, refund and subscription events, and save its signing secret as `DODO_WEBHOOK_SECRET`. Test and live mode have different secrets.
   - To email report links: verify a sending domain in Resend, then set the `RESEND_API_KEY` secret and `EMAIL_FROM`, such as `Vicugna <hello@reports.example.co.uk>`. The email box on `/free` appears once both are set.
4. Point a domain at it, set `SITE_URL`, and run one live check on Oratos and one on RealRank. Inspect raw answers and citations before sharing publicly.
5. Set `LEAD_WEBHOOK_URL` to a Make/Zapier/CRM webhook so every checker lead is saved and followed up. Customers are saved without it.
6. Check the privacy and terms pages, and add a contact email, before taking payment. Dodo is the seller of record and reviews the site before it allows live payments.

## Fulfilment before automation

Do not build accounts yet.

- £49 audit: run `/check`, read the answers, save the report as a PDF and email it within 48 hours.
- £29/month: repeat weekly, send a short email report with score change, competitor movement, new/lost citations and one fix. A spreadsheet plus this engine is enough for the first 10 customers.
- Automate scheduling, accounts and Search Console only after 10 paying customers or clear retention.

## Unit economics guardrails

Research estimate: a 10-prompt × 3-engine free check was about $0.33; this version uses 6 × 3 to cut cost, plus one small call to list names. The first real check cost about $0.37 on OpenRouter (28 December 2026). On Treg, one question to all three AIs cost $0.065 the same day, or about $0.39 a check. With ChatGPT and Gemini on the free app calls, only Claude's six questions cost money: about $0.14 a check. Each Treg call is capped at $0.10. Weekly 20 × 4 tracking was estimated around $3.80/customer/month on cheap tiers. Treat both as estimates and read actual Treg and OpenRouter usage after the first 20 checks.

Rules:

- Weekly, never daily, at £29.
- Cheap model tiers only; pin models and never fall back to a different one.
- Keep `MAX_LIVE_CHECKS_DAY` low until conversion is known.
- Add Cloudflare Turnstile and durable rate limiting (built in on Cloudflare; Upstash/KV elsewhere) before paid ads or a viral launch.
- Free check: stop it if 200 qualified checks bring no paying customer.

## 14-day launch plan

Days 1–2: deploy, live-test, create the Dodo products, privacy/terms, lead webhook.
Days 3–5: run checks for 30 local businesses with visible competitors. Send each owner their score, one raw answer naming a rival, and the link to the page. Do not mass-spam; personalise every message.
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
- ChatGPT and Gemini answers are read from the consumer apps by a supplier (cloro, through Treg). Ogho chose this on 29 December 2026, replacing the earlier official-APIs-only rule. Never scrape the apps ourselves.
