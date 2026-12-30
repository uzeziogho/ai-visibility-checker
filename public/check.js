import { renderReport } from '/report.js';
const $ = s => document.querySelector(s);
const form = $('#checker'), button = $('#submit'), status = $('#status'), error = $('#error'), report = $('#report');
// The free page and the private page share this file.
const free = 'free' in form.dataset;
const savedCode = sessionStorage.getItem('code');
if (savedCode && !free) form.code.value = savedCode;

form.addEventListener('submit', async event => {
  event.preventDefault();
  const { code, ...details } = Object.fromEntries(new FormData(form));
  error.textContent = ''; report.hidden = true; button.disabled = true;
  const started = Date.now();
  const tick = () => { status.textContent = `${free ? 'Asking ChatGPT and Gemini three questions each.' : 'Asking ChatGPT, Claude and Gemini six questions each.'} ${Math.round((Date.now() - started) / 1000)} seconds so far.`; };
  tick(); const timer = setInterval(tick, 1000);
  try {
    const res = await fetch(free ? '/api/free' : '/api/check', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(code && { 'X-Access-Code': code }) }, body: JSON.stringify(details) });
    const data = await res.json().catch(() => ({}));
    if (data.needsCode) form.code.focus();
    if (!res.ok || !data.score) throw new Error(data.errors?.join(' ') || 'The check failed. Please try again.');
    if (code) sessionStorage.setItem('code', code);
    renderReport(report, data, free ? { title: 'Get the full report', text: 'It asks twice as many questions, adds Claude, and tells you what to fix first.', button: 'Get my £49 report', href: '/buy/audit' } : { title: 'See if the fixes work', text: 'Get a fresh report every week and see whether you moved. Founding price: £29 a month. Cancel any time.', button: 'Track this weekly', href: new URL('/buy/founding', location).href });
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
