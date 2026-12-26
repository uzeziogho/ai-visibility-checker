const { runCheck } = require('../lib/checker');
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok:false, errors:['Method not allowed'] });
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    const result = await runCheck(req.body || {}, ip);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error(error);
    return res.status(502).json({ ok:false, errors:['The AI engines did not respond. Please try again shortly.'] });
  }
};
