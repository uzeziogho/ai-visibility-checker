// Draws a report. Used by the checker and by the example page.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = url => /^https?:\/\//i.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>` : esc(url);
// AI answers arrive as Markdown. This handles the parts they use most; everything is escaped first.
const format = s => esc(s)
  .replace(/^#{1,6}\s+(.*)$/gm, '<strong>$1</strong>')
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  .replace(/^(\s*)[*-]\s+/gm, '$1• ');
const times = n => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;

function headline({ business, score }) {
  const top = score.rivals[0];
  if (top && top.count > score.mentions) return `AI named ${esc(top.name)} ${times(top.count)}. It named ${esc(business)} ${score.mentions ? times(score.mentions) : 'in none of its answers'}.`;
  if (!score.mentions) return `AI did not name ${esc(business)} in any answer.`;
  return `AI named ${esc(business)} ${times(score.mentions)} in ${score.total} answers.`;
}
function bars({ business, score }) {
  const rows = [...score.rivals.map(r => ({ ...r, own: false })), { name: business, count: score.mentions, rate: score.mentionRate, own: true }].sort((a, b) => b.count - a.count);
  return `<ul class="bars">${rows.map(r => `<li class="${r.own ? 'own' : ''}"><span>${esc(r.name)}</span><span class="track"><i style="width:${r.rate}%"></i></span><span>${r.count} of ${score.total}</span></li>`).join('')}</ul>`;
}
const answer = a => `<p class="tags"><span>${esc(a.engine)}</span><span class="${a.mentioned ? 'yes' : 'no'}">${a.mentioned ? 'You were named' : 'You were not named'}</span>${a.cited ? '<span class="yes">Your website was used</span>' : ''}</p><p class="answer">${format(a.answer)}</p>${a.citations.length ? `<p class="fine">${a.citations.map(link).join('<br>')}</p>` : ''}`;

// One line on how the score was made. With no sources shown at all, only the mentions count.
const scoreLine = s => s.sourcesKnown ? 'Out of 100: up to 70 points for being named, up to 30 for your website being used as a source.' : 'Out of 100: the share of answers that named you. No answer showed its sources this time.';

// What the box under a report offers.
export const nextStep = free => free ? { title: 'Now find out what to fix', text: 'The full report asks twice as many questions, adds Claude, and lists what to fix first. It arrives by email within 48 hours of payment.', button: 'Get my £49 report', href: '/buy/audit' } : { title: 'See if the fixes work', text: 'We ask the same questions every week and show you whether you moved. £29 a month at the founding price. Cancel any time.', button: 'Start weekly reports', href: new URL('/buy/founding', location).href };
const day = value => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export function renderReport(element, d, cta) {
  const s = d.score;
  const date = day(d.generatedAt);
  const labels = { example: 'Example report with made-up names and answers', demo: 'Demo report, not real results', live: d.free ? 'Free check' : 'AI visibility report' };
  element.innerHTML = `<p class="fine">${labels[d.mode]} · ${esc(d.business)}, ${esc(d.location)} · ${date}</p>
<div class="summary"><p class="score"><strong>${s.visibilityScore}</strong> out of 100</p><div><h1 tabindex="-1">${headline(d)}</h1><p class="lede">We asked ${s.total} times in all. ${s.sourcesKnown ? `Your website was used as a source ${s.citations ? times(s.citations) : `in none of the ${s.sourcesKnown} answers that showed their sources`}.` : ''}</p>${d.previous ? `<p>Last time, on ${day(d.previous.generatedAt)}, the score was ${d.previous.score}.</p>` : ''}<p class="fine">${scoreLine(s)}</p><p class="fine">AI answers vary by person and day. This is a dated sample, not a guarantee.</p><button type="button" class="button quiet copy">${d.mode === 'example' ? 'Copy link to this example' : d.link ? 'Copy link to this report' : 'Copy this result'}</button></div></div>
${d.warning ? `<p class="warning">${esc(d.warning)}</p>` : ''}
<section><h2>Who AI names</h2>${bars(d)}</section>
${s.topCitedSources.length ? `<section><h2>Websites AI relied on</h2><p class="tags">${s.topCitedSources.map(x => `<span>${esc(x.domain)}: ${x.count}</span>`).join('')}</p></section>` : ''}
${d.fixes.length ? `<section><h2>What to fix first</h2><ol class="fixes">${d.fixes.map(f => `<li>${esc(f)}</li>`).join('')}</ol></section>` : ''}
<section><h2>Every answer</h2>${d.prompts.map((p, i) => {
    const group = d.answers.filter(a => a.prompt === p);
    return group.length ? `<details${i ? '' : ' open'}><summary>${esc(p)} <span class="fine">Named you in ${group.filter(a => a.mentioned).length} of ${group.length}</span></summary>${group.map(answer).join('')}</details>` : '';
  }).join('')}</section>
<section class="next dark"><div><h2>${esc(cta.title)}</h2><p>${esc(cta.text)}</p></div><a class="button" href="${esc(cta.href)}">${esc(cta.button)}</a></section>
<p class="fine">${esc(d.methodology)}</p>`;
  const copy = element.querySelector('.copy'), label = copy.textContent;
  // A report that was not saved has no link of its own to share.
  const text = d.mode === 'example' ? location.href : d.link || `${element.querySelector('h1').textContent} Score: ${s.visibilityScore} out of 100, from ${s.total} answers on ${date}. ${location.origin}`;
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; }
    catch { copy.textContent = 'Could not copy'; }
    setTimeout(() => { copy.textContent = label; }, 2000);
  });
  element.hidden = false;
}
