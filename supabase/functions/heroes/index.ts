// Sells the paid heroes for CORE. Deployed as the Supabase Edge Function "heroes".
// A purchase is a plain CORE transfer to the team wallet; this function checks it on chain.
import { createClient } from 'npm:@supabase/supabase-js@2';

const TEAM = '0xd71f26c83baba1fb65aa4859e63138c63c9082a4';
const PRICES: Record<string, number> = { luna: 5, mochi: 8, whiskers: 12, frosty: 18, cyber: 25 };
const OPENS = Date.parse('2026-12-31T23:59:00Z'); // before this only the team wallet can buy (for testing)
const RPCS = ['https://rpc.coredao.org', 'https://core.drpc.org', 'https://1rpc.io/core'];
const WCORE = '0x40375c92d9faf44d2f9db9bd9ba41a3317a2404f';
const QUOTE_MS = 15 * 60_000;

export class Fail extends Error { constructor(public code: string) { super(code); } }

async function getJson(url: string, init?: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function corePrice() {
  const [a, b] = await Promise.all([
    getJson('https://api.geckoterminal.com/api/v2/simple/networks/core/token_price/' + WCORE).then((j) => Number(j.data.attributes.token_prices[WCORE])),
    getJson('https://api.coingecko.com/api/v3/simple/price?ids=coredaoorg&vs_currencies=usd').then((j) => Number(j.coredaoorg.usd)),
  ]).catch(() => { throw new Fail('no_price'); });
  if (!(a > 0 && b > 0) || Math.abs(a - b) / Math.min(a, b) > 0.03) throw new Fail('no_price');
  return (a + b) / 2;
}
async function rpc(method: string, params: unknown[]) {
  for (const url of RPCS) {
    try {
      const j = await getJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      if (!j.error) return j.result;
    } catch { /* try the next one */ }
  }
  throw new Fail('rpc_down');
}
async function mac(secret: string, text: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const text = (q: any) => [q.player, q.hero, q.wallet, q.wei, q.issued, q.expires].join('|');

export async function handle(body: any, db: any, secret: string, now = Date.now()) {
  const { data: player } = await db.rpc('hero_player', { p_token: String(body.token ?? '') });
  if (!player) throw new Fail('not_player');

  if (body.action === 'quote') {
    const hero = String(body.hero), wallet = String(body.wallet ?? '').toLowerCase();
    if (!Object.hasOwn(PRICES, hero)) throw new Fail('bad_hero');
    if (!/^0x[0-9a-f]{40}$/.test(wallet)) throw new Fail('bad_wallet');
    if (now < OPENS && wallet !== TEAM) throw new Fail('not_open');
    const { data: has } = await db.from('hero_purchases').select('hero').eq('player_id', player).eq('hero', hero);
    if (has?.length) throw new Fail('owned');
    // the team paying itself is only a test of the flow, so it is priced at 5 cents
    // the random last six digits make each quote's amount unique
    const micro = BigInt(Math.ceil(((wallet === TEAM ? 0.05 : PRICES[hero]) / await corePrice()) * 1e6)) + BigInt(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000);
    const q: any = { player, hero, wallet, wei: (micro * 10n ** 12n).toString(), issued: now, expires: now + QUOTE_MS };
    q.sig = await mac(secret, text(q));
    return { quote: q, to: TEAM, usd: PRICES[hero] };
  }

  if (body.action === 'confirm') {
    const q = body.quote ?? {}, hash = String(body.txHash ?? '').trim().toLowerCase();
    if (q.player !== player || q.sig !== await mac(secret, text(q))) throw new Fail('bad_quote');
    if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new Fail('bad_hash');
    const [tx, receipt] = await Promise.all([rpc('eth_getTransactionByHash', [hash]), rpc('eth_getTransactionReceipt', [hash])]);
    if (!tx || !receipt) throw new Fail('pending');
    if (receipt.status !== '0x1') throw new Fail('tx_failed');
    if (String(tx.to).toLowerCase() !== TEAM || String(tx.from).toLowerCase() !== q.wallet || BigInt(tx.value) !== BigInt(q.wei)) throw new Fail('tx_mismatch');
    const block = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false]);
    const at = Number(BigInt(block.timestamp)) * 1000;
    // paid after this quote was made and before it ran out: an older payment cannot be reused
    if (at < q.issued - 30_000 || at > q.expires + 60_000) throw new Fail('tx_time');
    const { error } = await db.from('hero_purchases').insert({ tx_hash: hash, player_id: player, hero: q.hero, wallet: q.wallet, amount_wei: q.wei });
    if (error) throw new Fail(error.code === '23505' ? 'used' : 'db');
    return { ok: true, hero: q.hero };
  }
  throw new Fail('bad_action');
}

if (typeof Deno !== 'undefined' && Deno.serve) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, apikey, authorization', 'access-control-allow-methods': 'POST, OPTIONS' };
  Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'content-type': 'application/json' } });
    try {
      const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
      return reply(200, await handle(await req.json(), createClient(Deno.env.get('SUPABASE_URL')!, secret), secret));
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      return reply(400, { error: e instanceof Fail ? e.code : 'server' });
    }
  });
}
