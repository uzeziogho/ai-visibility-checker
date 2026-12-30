import { renderReport, nextStep } from '/report.js';
const $ = s => document.querySelector(s);
const form = $('#checker'), button = $('#submit'), status = $('#status'), error = $('#error'), report = $('#report');
// The free page and the private page share this file.
const free = 'free' in form.dataset;
const savedCode = sessionStorage.getItem('code');
if (savedCode && !free) form.code.value = savedCode;
// The products page links here with ?for=product, because a product has no town.
if (new URLSearchParams(location.search).get('for') === 'product') { form.location.value = 'online'; form.category.placeholder = 'invoicing app'; }

// Only offered once the site can send email.
if (free) fetch('/api/free').then(res => res.json()).then(settings => { $('#mail').hidden = !settings.email; }).catch(() => {});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const { code, ...details } = Object.fromEntries(new FormData(form));
  error.textContent = ''; report.hidden = true; button.disabled = true;
  const started = Date.now();
  const tick = () => { status.textContent = `${free ? 'Asking ChatGPT and Gemini three questions each' : 'Asking ChatGPT, Claude and Gemini six questions each'}, then counting who got named. This takes about a minute. ${Math.round((Date.now() - started) / 1000)} seconds so far.`; };
  tick(); const timer = setInterval(tick, 1000);
  try {
    const res = await fetch(free ? '/api/free' : '/api/check', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(code && { 'X-Access-Code': code }) }, body: JSON.stringify(details) });
    const data = await res.json().catch(() => ({}));
    if (data.needsCode) form.code.focus();
    if (!res.ok || !data.score) throw new Error(data.errors?.join(' ') || 'The check failed. Please try again.');
    if (code) sessionStorage.setItem('code', code);
    renderReport(report, data, nextStep(free));
    // Added as text, because the address was typed by the visitor.
    const note = data.notSaved ? 'This report was not saved, so it has no link. Save it as a PDF.' : details.email && free ? (data.emailed ? `We emailed a link to ${details.email}.` : data.link ? 'We could not send the email. Use “Copy link to this report” instead.' : 'We could not send the email. Use “Copy this result” instead.') : '';
    if (note) { const p = document.createElement('p'); p.className = 'saved'; p.textContent = note; report.prepend(p); }
    if (!free) {
      report.insertAdjacentHTML('afterbegin', '<p class="toolbar"><button type="button" class="button quiet">Save as PDF</button></p>');
      report.querySelector('.toolbar button').addEventListener('click', () => window.print());
    }
    report.scrollIntoView({ behavior: 'smooth' });
    report.querySelector('h1').focus({ preventScroll: true });
  } catch (problem) {
    error.textContent = problem.message;
  } finally {
    clearInterval(timer); status.textContent = ''; button.disabled = false;
  }
});
// The button starts disabled. Pressed before this file loads, it would reload the page with the details in its address.
button.disabled = false;
// A closed answer would be missing from the PDF.
addEventListener('beforeprint', () => report.querySelectorAll('details').forEach(d => { d.open = true; }));
