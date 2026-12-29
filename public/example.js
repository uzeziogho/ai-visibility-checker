import { renderReport } from '/report.js';
const report = document.querySelector('#report');
try {
  const res = await fetch('/api/example');
  if (!res.ok) throw new Error(`status ${res.status}`);
  renderReport(report, await res.json(), { title: 'See where your business stands', text: 'Your report has the same layout, with real answers about your trade and town.', button: 'Get my £49 report', href: '/buy/audit' });
} catch {
  report.innerHTML = '<p>The example did not load. Please refresh the page.</p>';
}
