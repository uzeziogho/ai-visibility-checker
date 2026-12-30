import { renderReport, nextStep } from '/report.js';
// Opens a saved report from its private link, /report#<id>.
const report = document.querySelector('#report');
const say = text => { report.innerHTML = '<p></p>'; report.firstChild.textContent = text; };
addEventListener('hashchange', () => location.reload());
try {
  const res = await fetch(`/api/report/${encodeURIComponent(location.hash.slice(1))}`);
  const data = await res.json().catch(() => ({}));
  if (data.score) renderReport(report, { ...data, link: location.href }, nextStep(data.free));
  else say(data.errors?.join(' ') || 'We can’t find this report. Check that you copied the whole link.');
} catch { say('The report did not load. Please refresh the page.'); }
addEventListener('beforeprint', () => report.querySelectorAll('details').forEach(d => { d.open = true; }));
