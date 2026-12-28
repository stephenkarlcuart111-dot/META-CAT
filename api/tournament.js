// Server side of the weekly tournament. Env vars (Vercel): TOURNAMENT_ADDRESS, QUOTE_SIGNER_KEY,
// SUPABASE_URL, SUPABASE_SERVICE_KEY. With any of them missing the tournament reports "not open".
const { ethers } = require('ethers');
const crypto = require('crypto');

const FEE_USD = 3, QUOTE_SECONDS = 90, MAX_GAP = 0.03;
const WCORE = '0x40375c92d9faf44d2f9db9bd9ba41a3317a2404f';
const RPCS = process.env.CORE_RPC_URL ? [process.env.CORE_RPC_URL] : ['https://rpc.coredao.org', 'https://rpc.ankr.com/core', 'https://1rpc.io/core'];
const ABI = [
  'function currentWeek() view returns (uint256)',
  'function weekEnd(uint256) pure returns (uint256)',
  'function weekInfo(uint256) view returns (uint128 pool,uint32 entries,bool finalized,bool refunding)',
  'function paid(uint256,address) view returns (uint256)',
];
const fail = (status, message) => Object.assign(new Error(message), { status });

async function chain(fn) {
  let last;
  for (const url of RPCS) {
    try {
      const p = new ethers.JsonRpcProvider(url, 1116, { staticNetwork: true });
      return await fn(new ethers.Contract(process.env.TOURNAMENT_ADDRESS, ABI, p));
    } catch (e) { last = e; }
  }
  throw fail(502, 'CORE network unreachable: ' + (last.shortMessage || last.message));
}

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
// two independent feeds must both answer and agree, otherwise no quote is given
async function corePrice() {
  const [a, b] = await Promise.all([
    getJson('https://api.geckoterminal.com/api/v2/simple/networks/core/token_price/' + WCORE).then(j => Number(j.data.attributes.token_prices[WCORE])),
    getJson('https://api.coingecko.com/api/v3/simple/price?ids=coredaoorg&vs_currencies=usd').then(j => Number(j.coredaoorg.usd)),
  ]).catch(() => { throw fail(503, 'Live CORE price is unavailable. Please try again.'); });
  if (!(a > 0 && b > 0) || Math.abs(a - b) / Math.min(a, b) > MAX_GAP) throw fail(503, 'Price feeds disagree. Please try again in a minute.');
  return (a + b) / 2;
}
const feeWei = price => {
  const p = BigInt(Math.round(price * 1e8)), n = BigInt(FEE_USD) * 10n ** 26n;
  return (n + p - 1n) / p; // round up, so the fee is never under $3
};

async function db(path, options = {}) {
  const key = process.env.SUPABASE_SERVICE_KEY;
  const r = await fetch(process.env.SUPABASE_URL + '/rest/v1/' + path, {
    ...options,
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Prefer: 'return=representation' },
  });
  if (!r.ok) throw fail(502, 'Score database error');
  return r.json();
}

// A player signs one message per week with their wallet; we hand back a token for that wallet and week.
const loginText = week => `META CAT Weekly Tournament\nSign in for week ${week}.\nThis is free and sends no transaction.`;
const tokenFor = (wallet, week) => crypto.createHmac('sha256', process.env.QUOTE_SIGNER_KEY).update(`session:${wallet}:${week}`).digest('hex');
function checkToken(wallet, week, token) {
  const good = Buffer.from(tokenFor(wallet, week));
  const got = Buffer.from(String(token));
  if (got.length !== good.length || !crypto.timingSafeEqual(got, good)) throw fail(401, 'Sign in again on the tournament page.');
}
const address = a => { if (!/^0x[0-9a-fA-F]{40}$/.test(a || '')) throw fail(400, 'Bad wallet address'); return a.toLowerCase(); };

// Highest score the game can plausibly produce in this much time. Cheaters inside the limit
// are still possible, which is why winners are reviewed before payout.
const scoreLimit = seconds => 600 + Math.floor(seconds * 900);

const actions = {
  async status() {
    return chain(async c => {
      const week = await c.currentWeek(), [info, end] = await Promise.all([c.weekInfo(week), c.weekEnd(week)]);
      return { open: true, address: process.env.TOURNAMENT_ADDRESS, week: Number(week), endsAt: Number(end), poolWei: info[0].toString(), entries: Number(info[1]), feeUsd: FEE_USD };
    });
  },
  async quote(b) {
    const wallet = address(b.wallet), price = await corePrice();
    const week = await chain(c => c.currentWeek());
    const amount = feeWei(price), deadline = Math.floor(Date.now() / 1000) + QUOTE_SECONDS;
    const nonce = BigInt('0x' + crypto.randomBytes(16).toString('hex'));
    const digest = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
      ['uint256', 'address', 'address', 'uint256', 'uint256', 'uint256', 'uint256'],
      [1116, process.env.TOURNAMENT_ADDRESS, wallet, week, amount, deadline, nonce]));
    const sig = await new ethers.Wallet(process.env.QUOTE_SIGNER_KEY).signMessage(ethers.getBytes(digest));
    return { week: Number(week), amountWei: amount.toString(), deadline, nonce: nonce.toString(), sig, price };
  },
  async login(b) {
    const wallet = address(b.wallet), week = Number(await chain(c => c.currentWeek()));
    let signer;
    try { signer = ethers.verifyMessage(loginText(week), b.signature).toLowerCase(); } catch (e) { throw fail(400, 'Bad signature'); }
    if (signer !== wallet) throw fail(401, 'Signature does not match the wallet');
    return { week, token: tokenFor(wallet, week) };
  },
  async start(b) {
    const wallet = address(b.wallet);
    const [week, amount] = await chain(async c => { const w = await c.currentWeek(); return [Number(w), await c.paid(w, wallet)]; });
    checkToken(wallet, week, b.token);
    if (amount === 0n) throw fail(402, 'No paid entry for this week.');
    const [row] = await db('tournament_runs', { method: 'POST', body: JSON.stringify({ week, wallet }) });
    return { runId: row.id };
  },
  async finish(b) {
    const wallet = address(b.wallet), score = Number(b.score);
    if (!/^[0-9a-f-]{36}$/.test(b.runId || '') || !Number.isInteger(score) || score < 0 || score > 5e7) throw fail(400, 'Bad run');
    const week = Number(await chain(c => c.currentWeek()));
    checkToken(wallet, week, b.token);
    const filter = `tournament_runs?id=eq.${b.runId}&wallet=eq.${wallet}&week=eq.${week}&finished_at=is.null`;
    const [run] = await db(filter + '&select=started_at');
    if (!run) throw fail(409, 'This run is unknown, already submitted, or from another week.');
    const seconds = (Date.now() - Date.parse(run.started_at)) / 1000;
    const flag = score > scoreLimit(seconds) ? 'impossible_score' : null;
    const done = await db(filter, { method: 'PATCH', body: JSON.stringify({ score, duration_s: Math.round(seconds), flag, finished_at: new Date().toISOString() }) });
    if (!done.length) throw fail(409, 'Run already submitted.');
    return { accepted: !flag };
  },
  async board(b) {
    const week = b.week ? Number(b.week) : Number(await chain(c => c.currentWeek()));
    if (!Number.isInteger(week) || week < 0) throw fail(400, 'Bad week');
    const rows = await db(`tournament_best?week=eq.${week}&order=score.desc,finished_at.asc&limit=50&select=wallet,score,duration_s,finished_at`);
    return { week, rows };
  },
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const input = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}) : req.query;
  const action = String((req.query && req.query.action) || '');
  if (!['TOURNAMENT_ADDRESS', 'QUOTE_SIGNER_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY'].every(k => process.env[k]))
    return res.status(200).json({ open: false });
  try {
    if (!Object.prototype.hasOwnProperty.call(actions, action)) throw fail(404, 'Unknown action');
    if (['quote', 'login', 'start', 'finish'].includes(action) && req.method !== 'POST') throw fail(405, 'POST only');
    res.status(200).json(await actions[action](input));
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Server error' });
  }
};
module.exports.feeWei = feeWei;
module.exports.scoreLimit = scoreLimit;
module.exports.loginText = loginText;
