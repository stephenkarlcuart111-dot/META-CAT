// Vercel function: forwards a few read-only Core Scan requests so the API key never reaches the browser.
// Set CORESCAN_API_KEY in Vercel > Project > Settings > Environment Variables, then redeploy.
const ACTIONS = { txlist: 'account', getsourcecode: 'contract' };
module.exports = async (req, res) => {
  const { action, address } = req.query;
  const key = process.env.CORESCAN_API_KEY;
  if (!key) return res.status(501).json({ status: '0', message: 'CORESCAN_API_KEY not set' });
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, action) || !/^0x[0-9a-fA-F]{40}$/.test(address || ''))
    return res.status(400).json({ status: '0', message: 'bad request' });
  const q = new URLSearchParams({ module: ACTIONS[action], action, address, apikey: key });
  if (action === 'txlist') { q.set('page', '1'); q.set('offset', '50'); q.set('sort', 'desc'); }
  try {
    const r = await fetch('https://openapi.coredao.org/api?' + q);
    const j = await r.json();
    res.setHeader('Cache-Control', 's-maxage=30');
    res.status(200).json(j);
  } catch (e) {
    res.status(502).json({ status: '0', message: 'Core Scan unreachable' });
  }
};
