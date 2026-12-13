// Builds stats.json for FOBO Scanner: price, market cap, 24h volume/trades/change,
// holders, floor and downside for every fobo.fun token. Incremental: keeps state in
// .state/state.json (floor positions, balances) so later runs only read new blocks.
import fs from 'fs';
import path from 'path';

const RPC = process.env.RPC || 'https://rpc.mainnet.chain.robinhood.com';
const DIR = process.argv[2] || '.';
const STATE = path.join(process.env.STATE_DIR || path.join(DIR, '.state'), 'state.json');
const PM = '0x8366a39cc670b4001a1121b8f6a443a643e40951';
const HOOK = '0x0af57f62982d03066ef917acad87f771c06528ec';
const FOBO = '0x000de658153f47f23e92973c8eb1e89762703676';
const ETH = '0x0000000000000000000000000000000000000000';
const START = 98_500_000;
const T = {
  swap: '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f',
  ml: '0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec',
  init: '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438',
  transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
};
const IGNORE = new Set([PM, HOOK, ETH, '0x000000000000000000000000000000000000dead']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = n => '0x' + BigInt(n).toString(16);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

let calls = 0;
async function post(body) {
  for (let a = 0; a < 12; a++) {
    try {
      calls++;
      const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (res.status === 429 || res.status >= 500) { await sleep(1000 * (a + 1)); continue; }
      const j = await res.json();
      const errs = Array.isArray(j) ? j.filter(x => x.error) : (j.error ? [j] : []);
      if (errs.some(x => x.error.code === 429)) { await sleep(1000 * (a + 1)); continue; }
      return j;
    } catch (e) { await sleep(1000 * (a + 1)); }
  }
  throw new Error('rpc failed');
}
async function rpc(method, params) {
  const j = await post({ jsonrpc: '2.0', id: 1, method, params });
  if (j.error) { const e = new Error(j.error.message); e.rpc = true; throw e; }
  return j.result;
}
async function batch(reqs, size = 20) {
  const out = [];
  for (let i = 0; i < reqs.length; i += size) {
    const chunk = reqs.slice(i, i + size);
    const j = await post(chunk.map((r, k) => ({ jsonrpc: '2.0', id: k, ...r })));
    const arr = Array.isArray(j) ? j : [];
    arr.sort((a, b) => a.id - b.id);
    for (let k = 0; k < chunk.length; k++) out.push(arr[k] ? arr[k].result : null);
  }
  return out;
}
// getLogs with automatic splitting on range and result-count limits
async function getLogs(filter, from, to, maxSpan, label) {
  const out = []; let i = 0; const n = Math.ceil((to - from + 1) / maxSpan);
  for (let f = from; f <= to; f += maxSpan) {
    const t = Math.min(f + maxSpan - 1, to);
    out.push(...await getRange(filter, f, t));
    if (label && ++i % 50 === 0) log(label, i + '/' + n, out.length);
  }
  return out;
}
async function getRange(filter, f, t) {
  try { return await rpc('eth_getLogs', [{ ...filter, fromBlock: hex(f), toBlock: hex(t) }]); }
  catch (e) {
    if (!e.rpc || f >= t || !/limit|exceed|too many|response size|timed out|timeout/i.test(e.message) || /selectors/i.test(e.message)) throw e;
    const m = Math.floor((f + t) / 2);
    return [...await getRange(filter, f, m), ...await getRange(filter, m + 1, t)];
  }
}
const word = (d, i) => d.slice(2 + i * 64, 2 + (i + 1) * 64);
const sInt = (w, bits) => BigInt.asIntN(bits, BigInt('0x' + w));
const tAddr = t => '0x' + t.slice(26).toLowerCase();
function decStr(h) {
  if (!h || h === '0x') return '';
  try { const off = Number(BigInt('0x' + word(h, 0))); const len = Number(BigInt('0x' + h.slice(2 + off * 2, 2 + off * 2 + 64))); return Buffer.from(h.slice(2 + off * 2 + 64, 2 + off * 2 + 64 + len * 2), 'hex').toString('utf8'); }
  catch { return ''; }
}
// keccak for the PoolManager pools mapping slot
import { keccak256, encodeAbiParameters } from 'viem';
const poolSlot = id => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [id, 6n]));

// ------------------------------------------------------------------
const tokensPath = path.join(DIR, 'tokens.json');
const DB = JSON.parse(fs.readFileSync(tokensPath, 'utf8'));
for (const t of DB.tokens) { t.token = t.token.toLowerCase(); t.quote = t.quote.toLowerCase(); }
const quotes = {}; for (const k in DB.quotes) quotes[k.toLowerCase()] = DB.quotes[k]; DB.quotes = quotes;
let state = { lastBlock: START - 1, positions: {}, balances: {} };
try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); log('state from block', state.lastBlock); } catch { log('no state, full build'); }

const head = parseInt(await rpc('eth_blockNumber', []), 16);
const headTs = parseInt((await rpc('eth_getBlockByNumber', [hex(head), false])).timestamp, 16);
log('head', head);

// 1. new launches since the snapshot
{
  const from = DB.snapshotBlock + 1;
  if (from <= head) {
    const logs = await getLogs({ address: PM, topics: [T.init] }, from, head, 2_000_000);
    const fresh = logs.filter(l => ('0x' + word(l.data, 2).slice(24)).toLowerCase() === HOOK && !DB.tokens.some(t => t.id === l.topics[1]));
    if (fresh.length) {
      const r = await batch(fresh.flatMap(l => { const tok = tAddr(l.topics[3]); return [{ method: 'eth_call', params: [{ to: tok, data: '0x06fdde03' }, 'latest'] }, { method: 'eth_call', params: [{ to: tok, data: '0x95d89b41' }, 'latest'] }, { method: 'eth_getTransactionByHash', params: [l.transactionHash] }]; }), 15);
      fresh.forEach((l, i) => {
        const tx = r[i * 3 + 2];
        DB.tokens.push({ id: l.topics[1], dec: null, token: tAddr(l.topics[3]), quote: tAddr(l.topics[2]), name: decStr(r[i * 3]), symbol: decStr(r[i * 3 + 1]), creator: tx?.from?.toLowerCase(), block: parseInt(l.blockNumber, 16), time: tx?.blockTimestamp ? parseInt(tx.blockTimestamp, 16) : null, tx: l.transactionHash });
      });
      log('new launches', fresh.length);
    }
    DB.snapshotBlock = head;
  }
}
// token decimals: read from each new token's contract (all existing fobo.fun tokens were verified as 18)
{
  const need = DB.tokens.filter(t => t.dec == null);
  if (need.length) {
    const r = await batch(need.map(t => ({ method: 'eth_call', params: [{ to: t.token, data: '0x313ce567' }, 'latest'] })), 20);
    need.forEach((t, i) => { const d = r[i] ? parseInt(r[i], 16) : NaN; t.dec = Number.isFinite(d) && d <= 36 ? d : 18; });
  }
}
const byId = new Map(DB.tokens.map(t => [t.id, t]));
const ids = DB.tokens.map(t => t.id);

// 2. current tick for every pool (slot0 via extsload)
const slot0 = await batch(ids.map(id => ({ method: 'eth_call', params: [{ to: PM, data: '0x1e2eaeaf' + poolSlot(id).slice(2) }, 'latest'] })), 20);
const tickOf = new Map();
ids.forEach((id, i) => { if (slot0[i] && slot0[i] !== '0x') { const w = BigInt(slot0[i]); if (w !== 0n) tickOf.set(id, Number(BigInt.asIntN(24, (w >> 160n) & 0xffffffn))); } });
log('ticks', tickOf.size);
const qdec = q => (DB.quotes[q] || {}).decimals ?? 18;
const priceQ = (tick, q, tdec = 18) => 1 / (Math.pow(1.0001, tick) * Math.pow(10, qdec(q) - tdec));
const foboT = DB.tokens.find(t => t.token === FOBO);
const foboEth = priceQ(tickOf.get(foboT.id), ETH);
const qEth = q => q === ETH ? 1 : q === FOBO ? foboEth : null;

// 3. total supply
const sup = await batch(DB.tokens.map(t => ({ method: 'eth_call', params: [{ to: t.token, data: '0x18160ddd' }, 'latest'] })), 20);
log('supplies');

// 4. swaps in the last 24h
let from24 = head - 1_000_000;
{ // find the block 24h ago
  let lo = head - 3_000_000, hi = head;
  while (hi - lo > 2000) { const m = Math.floor((lo + hi) / 2); const ts = parseInt((await rpc('eth_getBlockByNumber', [hex(m), false])).timestamp, 16); if (ts < headTs - 86400) lo = m; else hi = m; }
  from24 = hi;
}
const vol = new Map();
for (let g = 0; g < ids.length; g += 900) {
  const group = ids.slice(g, g + 900);
  const logs = await getLogs({ address: PM, topics: [T.swap, group] }, from24, head, 99_000);
  for (const l of logs) {
    const id = l.topics[1], d = l.data;
    const a0 = sInt(word(d, 0), 128), a1 = sInt(word(d, 1), 128), tick = Number(sInt(word(d, 4), 24));
    const v = vol.get(id) || { q: 0, n: 0, buys: 0, first: tick };
    v.q += Math.abs(Number(a0)) / Math.pow(10, qdec(byId.get(id).quote)); v.n++; if (a1 > 0n) v.buys++;
    vol.set(id, v);
  }
}
log('24h swaps for', vol.size, 'pools, from block', from24);

// 5. floor positions (incremental)
const hookTopic = '0x' + HOOK.slice(2).padStart(64, '0');
{
  const mlFrom = (state.mlBlock ?? state.lastBlock) + 1;
  const logs = mlFrom <= head ? await getLogs({ address: PM, topics: [T.ml, null, hookTopic] }, mlFrom, head, 9_000_000) : [];
  for (const l of logs) {
    const id = l.topics[1]; if (!byId.has(id)) continue;
    const d = l.data, tl = Number(sInt(word(d, 0), 24)), tu = Number(sInt(word(d, 1), 24)), dl = sInt(word(d, 2), 256);
    const P = state.positions[id] || (state.positions[id] = {});
    const k = tl + ':' + tu; const cur = BigInt(P[k] || '0') + dl;
    if (cur === 0n) delete P[k]; else P[k] = cur.toString();
  }
  log('liquidity events', logs.length);
  state.mlBlock = head;
  fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state));
}

// 6. holders (incremental balances, checkpointed so a crash resumes)
{
  const addrs = DB.tokens.map(t => t.token);
  const saveState = () => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state)); };
  let trFrom = (state.trBlock ?? state.lastBlock) + 1;
  const WINDOW = 4_000_000, budget = Number(process.env.TR_BUDGET_MS || 0), t0 = Date.now();
  let n = 0;
  while (trFrom <= head) {
    const trTo = Math.min(trFrom + WINDOW - 1, head);
    for (let g = 0; g < addrs.length; g += 900) {
      const group = addrs.slice(g, g + 900);
      const logs = await getLogs({ address: group, topics: [T.transfer] }, trFrom, trTo, 99_000);
      for (const l of logs) {
        const tok = l.address.toLowerCase(), from = tAddr(l.topics[1]), to = tAddr(l.topics[2]), v = BigInt('0x' + word(l.data, 0));
        const B = state.balances[tok] || (state.balances[tok] = {});
        if (!IGNORE.has(from)) { const x = BigInt(B[from] || '0') - v; if (x <= 0n) delete B[from]; else B[from] = x.toString(); }
        if (!IGNORE.has(to)) { const x = BigInt(B[to] || '0') + v; if (x <= 0n) delete B[to]; else B[to] = x.toString(); }
        n++;
      }
    }
    state.trBlock = trTo; saveState();
    log('transfers through block', trTo, 'total', n);
    trFrom = trTo + 1;
    if (budget && Date.now() - t0 > budget && trFrom <= head) { log('budget reached, rerun to continue'); process.exit(3); }
  }
}
state.lastBlock = head; state.trBlock = head; state.mlBlock = head;

// 7. assemble
const rows = {};
for (const t of DB.tokens) {
  const tick = tickOf.get(t.id);
  const pq = tick != null ? priceQ(tick, t.quote, t.dec ?? 18) : null;
  const qe = qEth(t.quote);
  const pe = pq != null && qe != null ? pq * qe : null;
  const supply = sup[DB.tokens.indexOf(t)] ? Number(BigInt(sup[DB.tokens.indexOf(t)])) / Math.pow(10, t.dec ?? 18) : null;
  const v = vol.get(t.id);
  // floor: narrow hook position at or above the current tick
  let floorQ = null, depthQ = null;
  const P = state.positions[t.id] || {};
  const narrow = Object.entries(P).map(([k, L]) => { const [tl, tu] = k.split(':').map(Number); return { tl, tu, L: Number(L) }; }).filter(p => p.tu - p.tl <= 200 && (tick == null || p.tu > tick)).sort((a, b) => a.tl - b.tl);
  if (narrow.length) { const f = narrow[0]; floorQ = priceQ(f.tl, t.quote, t.dec ?? 18); const sa = Math.pow(1.0001, Math.max(f.tl, tick ?? f.tl) / 2), sb = Math.pow(1.0001, f.tu / 2); depthQ = f.L * (1 / sa - 1 / sb) / Math.pow(10, qdec(t.quote)); }
  const downside = pq && floorQ ? Math.max(0, 1 - floorQ / pq) : null;
  const change = v && v.n >= 2 && tick != null ? priceQ(tick, t.quote, t.dec ?? 18) / priceQ(v.first, t.quote, t.dec ?? 18) - 1 : null;
  const holders = Object.values(state.balances[t.token] || {}).filter(v => BigInt(v) * 1000000n > 10n ** BigInt(t.dec ?? 18)).length; // ignore dust under 1e-6 tokens
  const r = x => x == null || !isFinite(x) ? null : +x.toPrecision(5);
  rows[t.token] = [r(pq), r(pe), r(pe != null && supply ? pe * supply : null), r(v && qe != null ? v.q * qe : null), v ? v.n : 0, r(change), holders, r(floorQ), r(downside), r(depthQ != null && qe != null ? depthQ * qe : null), v ? v.buys : 0];
}
const stats = { updated: headTs, block: head, foboEth: +foboEth.toPrecision(6), cols: ['priceQ', 'priceEth', 'mcapEth', 'vol24Eth', 'trades24', 'change24', 'holders', 'floorQ', 'downside', 'depthEth', 'buys24'], rows };
fs.writeFileSync(path.join(DIR, 'stats.json'), JSON.stringify(stats));
fs.writeFileSync(tokensPath, JSON.stringify(DB));
fs.mkdirSync(path.dirname(STATE), { recursive: true });
fs.writeFileSync(STATE, JSON.stringify(state));
log('done', DB.tokens.length, 'tokens,', calls, 'rpc calls');
