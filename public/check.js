import { renderReport } from '/report.js';
const $ = s => document.querySelector(s);
const form = $('#checker'), button = $('#submit'), status = $('#status'), error = $('#error'), report = $('#report'), codeField = $('#codeField');
const savedCode = sessionStorage.getItem('code');
if (savedCode) { form.code.value = savedCode; codeField.hidden = false; }

form.addEventListener('submit', async event => {
  event.preventDefault();
  const { code, ...details } = Object.fromEntries(new FormData(form));
  error.textContent = ''; report.hidden = true; button.disabled = true;
  const started = Date.now();
  const tick = () => { status.textContent = `Asking ChatGPT, Claude and Gemini six questions each. ${Math.round((Date.now() - started) / 1000)} seconds so far.`; };
  tick(); const timer = setInterval(tick, 1000);
  try {
    const res = await fetch('/api/check', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(code && { 'X-Access-Code': code }) }, body: JSON.stringify(details) });
    const data = await res.json().catch(() => ({}));
    if (data.needsCode) { codeField.hidden = false; form.code.focus(); }
    if (!res.ok || !data.score) throw new Error(data.errors?.join(' ') || 'The check failed. Please try again.');
    if (code) sessionStorage.setItem('code', code);
    renderReport(report, data, { title: 'See if the fixes work', text: 'We repeat this check every week and email you what changed. Founding price: £29 a month. Cancel any time.', button: 'Track this weekly', href: new URL('/buy/founding', location).href });
    report.insertAdjacentHTML('afterbegin', '<p class="toolbar"><button type="button" class="button quiet">Save as PDF</button></p>');
    report.querySelector('.toolbar button').addEventListener('click', () => window.print());
    report.scrollIntoView({ behavior: 'smooth' });
    report.querySelector('h1').focus({ preventScroll: true });
  } catch (problem) {
    error.textContent = problem.message;
  } finally {
    clearInterval(timer); status.textContent = ''; button.disabled = false;
  }
});
// A closed answer would be missing from the PDF.
addEventListener('beforeprint', () => report.querySelectorAll('details').forEach(d => { d.open = true; }));
