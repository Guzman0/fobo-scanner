# FOBO Scanner

A risk report for every fobo.fun token on Robinhood Chain, built for #FOBOHackathon.

fobo.fun gives every token a price floor that only rises. That makes one question answerable for the first time: **how much can I lose from here?** FOBO Scanner answers it for any of the ~1,900 fobo.fun tokens, alongside the other things worth checking before buying.

## What it shows

**Token report**
- **Price**, from the token's latest swap in its Uniswap v4 pool
- **Floor price**, read from the fobo hook's liquidity wall below the price
- **Downside to floor**, how far the price can fall before the wall starts buying
- **Floor wall depth**, how much ETH (or FOBO) sits in the wall
- **Creator** and how much they still hold
- **Top holders** and concentration, rebuilt from every transfer
- **Launch snipers**, every buy in the first 60 seconds, with same-block bundles flagged
- A plain-language **verdict** that combines all of the above

**Sniper board**
- Scans the last 150, 400 or 1,000 launches for wallets that buy in the first minute
- Flags wallets that hit 3+ launches (likely bots) and serial launchers (wallets creating many tokens)

## How it works

No backend and no private API. The page reads Robinhood Chain directly from the browser through the public RPC (`https://rpc.mainnet.chain.robinhood.com`, chain ID 4663), so every number can be checked on the explorer.

| Contract | Address |
|---|---|
| Uniswap v4 PoolManager | `0x8366a39cc670b4001a1121b8f6a443a643e40951` |
| fobo.fun floor hook | `0x0af57f62982d03066ef917acad87f771c06528ec` |
| $FOBO | `0x000de658153f47f23e92973c8eb1e89762703676` |

- **Launches:** every `Initialize` event on the PoolManager whose `hooks` is the fobo hook. `tokens.json` is a snapshot of these with names and creators. Newer launches are picked up live on page load.
- **Floor:** the hook keeps a narrow, one-tick-spacing liquidity position just below the price that holds only the quote asset. FOBO Scanner rebuilds the hook's open positions from `ModifyLiquidity` events. The floor is the lower price edge of that wall. Cross-check: for $FOBO, wall depth divided by tokens outside the pool comes out at the floor price, matching fobo's own description ("a buy wall sized to buy back every token held outside the pool").
- **Snipers:** `Swap` events in the first 60 seconds after the pool's creation, using block timestamps, with the buyer taken from each transaction's sender.

## Run it

It's a static site: `index.html` and `tokens.json`. Serve the folder with any static host (GitHub Pages, Netlify, Vercel) or locally with `python -m http.server`.

To refresh the token snapshot, run the scripts in the parent project (`probe5.mjs` then `snapshot.mjs`).

Not financial advice.
