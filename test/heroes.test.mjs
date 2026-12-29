// Run: npx tsx test/heroes.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../supabase/functions/heroes/index.ts', import.meta.url), 'utf8').replace(/^import .*supabase-js.*$/m, '');
const tmp = new URL('./.heroes.tmp.ts', import.meta.url);
fs.writeFileSync(tmp, src);
const { handle } = await import(tmp.href);
fs.unlinkSync(tmp);

const TEAM = '0xd71f26c83baba1fb65aa4859e63138c63c9082a4', ME = '0x' + '1'.repeat(40), NOW = Date.parse('2027-01-05T00:00:00Z');
const rows = [], txs = {};
const db = {
  rpc: async (_n, a) => ({ data: { 'tok-a': 1, 'tok-b': 2 }[a.p_token] ?? null }),
  from: () => ({
    select: () => ({ eq: (_k, p) => ({ eq: async (_k2, h) => ({ data: rows.filter((r) => r.player_id === p && r.hero === h) }) }) }),
    insert: async (r) => rows.some((x) => x.tx_hash === r.tx_hash) ? { error: { code: '23505' } } : (rows.push(r), {}),
  }),
};
globalThis.fetch = async (url, init) => {
  const ok = (j) => ({ ok: true, json: async () => j });
  if (url.includes('geckoterminal')) return ok({ data: { attributes: { token_prices: { '0x40375c92d9faf44d2f9db9bd9ba41a3317a2404f': '0.05' } } } });
  if (url.includes('coingecko')) return ok({ coredaoorg: { usd: 0.05 } });
  const { method, params } = JSON.parse(init.body), t = txs[params[0]];
  if (method === 'eth_getTransactionByHash') return ok({ result: t ?? null });
  if (method === 'eth_getTransactionReceipt') return ok({ result: t ? { status: t.status, blockNumber: params[0] } : null });
  return ok({ result: { timestamp: '0x' + Math.floor(txs[params[0]].at / 1000).toString(16) } });
};
const run = (b, now = NOW) => handle(b, db, 'secret', now);
const no = async (b, code, now) => assert.rejects(run(b, now), { code });
const hash = (n) => '0x' + String(n).repeat(64);
const pay = (n, q, over = {}) => { txs[hash(n)] = { from: ME, to: TEAM, value: '0x' + BigInt(q.wei).toString(16), status: '0x1', at: NOW + 5000, ...over }; return hash(n); };

await no({ action: 'quote', token: 'nobody', hero: 'luna', wallet: ME }, 'not_player');
await no({ action: 'quote', token: 'tok-a', hero: 'milo', wallet: ME }, 'bad_hero');
await no({ action: 'quote', token: 'tok-a', hero: 'luna', wallet: ME }, 'not_open', Date.parse('2026-12-30T00:00:00Z'));
const { quote } = await run({ action: 'quote', token: 'tok-a', hero: 'luna', wallet: ME });
const core = Number(BigInt(quote.wei)) / 1e18;
assert.ok(core >= 100 && core < 101, 'about $5 of CORE: ' + core);
const c = (h, q = quote, token = 'tok-a') => ({ action: 'confirm', token, quote: q, txHash: h });
await no(c(hash(9)), 'pending');
await no(c(pay(2, quote, { to: ME })), 'tx_mismatch');
await no(c(pay(3, quote, { value: '0x1' })), 'tx_mismatch');
await no(c(pay(4, quote, { from: TEAM })), 'tx_mismatch');
await no(c(pay(5, quote, { status: '0x0' })), 'tx_failed');
await no(c(pay(6, quote, { at: NOW - 3600_000 })), 'tx_time');
await no(c(pay(7, quote), { ...quote, hero: 'cyber' }), 'bad_quote');
await no(c(hash(7), quote, 'tok-b'), 'bad_quote');
assert.deepEqual(await run(c(hash(7))), { ok: true, hero: 'luna' });
await no(c(hash(7)), 'used');
await no({ action: 'quote', token: 'tok-a', hero: 'luna', wallet: ME }, 'owned');
const t = await run({ action: 'quote', token: 'tok-b', hero: 'cyber', wallet: TEAM });
assert.ok(Number(BigInt(t.quote.wei)) / 1e18 < 2.1, 'team test price');
console.log('ALL HERO PAYMENT TESTS PASSED');
