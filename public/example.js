import { renderReport } from '/report.js';
const report = document.querySelector('#report');
try {
  const res = await fetch('/api/example');
  if (!res.ok) throw new Error(`status ${res.status}`);
  renderReport(report, await res.json(), { title: 'See where your business stands', text: 'The free check shows who ChatGPT and Gemini name in about a minute. No email needed.', button: 'See my free report', href: '/free' });
} catch {
  report.innerHTML = '<p>The example did not load. Please refresh the page.</p>';
}
