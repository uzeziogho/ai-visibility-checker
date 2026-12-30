const { KEEP_REPORT_DAYS } = require('./records');

// Emails go through Resend. Without both settings the site does not ask for an address.
const canEmail = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

// Returns whether Resend accepted it. The text leaves out everything the visitor typed, so nobody can use the form to send their own words to a stranger.
async function sendReportLink(to, link) {
  const text = `Here is who ChatGPT and Gemini named when we asked about businesses like yours:

${link}

Anyone with the link can open it. It works for ${KEEP_REPORT_DAYS} days.

You got this because someone typed this address into the free check on our website. If that wasn’t you, ignore this email. We won’t send you anything else.

We can’t read replies to this address. To reach us, go to https://oratosdigital.co.uk

Vicugna, made by Oratos Digital`;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject: 'Your free check: who AI named', text })
    });
    if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return true;
  } catch (error) {
    console.error(`Report email failed: ${error.message}`);
    return false;
  }
}
module.exports = { canEmail, sendReportLink };
