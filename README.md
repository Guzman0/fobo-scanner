# FOBO Scanner

A risk report for every fobo.fun token on Robinhood Chain, built for #FOBOHackathon.

**Live:** https://fobo-scanner.vercel.app
**Token:** $SCANNER (Floor Scanner) on fobo.fun, paired with $FOBO: `0x29807c28d2648486c20365820b38176a251ff24a`

Every fobo.fun token has an on-chain liquidity floor in its trading pair that only moves up. FOBO Scanner rebuilds that floor from the chain for all ~1,900 fobo.fun tokens, shows how far the price is above it, and adds the other checks worth making before buying: who holds the supply, what the creator kept, who bought in the first minute, and what those buyers did next.

The floor is not a guarantee against losses. It is measured in the token's pair (ETH, FOBO and so on), and the pair token can lose value in dollars too.

## What it shows

**Token report**
- **Distance to floor:** how far the price can fall, in its pair, before the floor starts buying
- **Floor price, floor pot depth**, and how many times the floor has risen
- **Market cap, 24h volume, 24h change, holders and trades**
- **Top holders.** Concentration is shown for freely tradable wallets, with fobo.fun's vesting lock reported separately (and a figure including it)
- **Creator exposure:** the creator wallet's balance plus any tokens in fobo.fun's vesting lock
- **First-minute buyers**, credited to the wallet that actually received the tokens, with suspected same-block bundles flagged and whether each buyer has since sold
- **A verdict with a breakdown** (floor protection, holder concentration, creator exposure, launch activity, data confidence). Every line has a "Show evidence" list of links to the transactions, blocks and addresses behind it
- **"Not enough data"** when key data is missing or unverified, instead of treating it as healthy
- **"Last verified"** block number and time on every report

**Explore:** rank every token by market cap, 24h volume, holders, top gainers, closest to floor, deepest floors, most traded or newest.

**Bot watch:** scan the last 150, 400 or 1,000 launches for:
- wallets that buy in the first 60 seconds: launches entered, share of launches hit, average entry time, ETH spent, supply bought, and whether they sold or dumped afterwards
- a chronological history for each wallet, with its linked wallets and transaction links
- suspected linked wallets, grouped only on repeated evidence (see below)
- serial launchers: wallets creating many tokens

## How it works

No backend and no private API. The page reads Robinhood Chain directly from the browser through the public RPC (`https://rpc.mainnet.chain.robinhood.com`, chain ID 4663), so every number can be checked on the explorer.

| Contract | Address |
|---|---|
| Uniswap v4 PoolManager | `0x8366a39cc670b4001a1121b8f6a443a643e40951` |
| fobo.fun floor hook | `0x0af57f62982d03066ef917acad87f771c06528ec` |
| fobo.fun launchpad | `0xd7e538e98a208fd19e46bc549ff4710c33664e18` |
| fobo.fun vesting lock | `0x51d217ecf7c0e4ebf54258444b9617d012fd7d0a` |
| $FOBO | `0x000de658153f47f23e92973c8eb1e89762703676` |

- **Launches:** every `Initialize` event on the PoolManager whose `hooks` is the fobo hook.
- **Floor:** the hook keeps a narrow liquidity position just below the price that holds only the pair token. FOBO Scanner rebuilds the hook's open positions from `ModifyLiquidity` events. The floor is the edge of that position nearest the price. Cross-check: for $FOBO, the pot depth divided by tokens outside the pool matches the floor price, and fobo.fun's own "× floor" figure matches the distance to floor.
- **First-minute buyers:** `Swap` events in the first 60 seconds after the pool was created, using block timestamps. The buyer is the wallet that ended up with the tokens, traced through the token's `Transfer` logs in each transaction receipt, so buys routed through routers, aggregators or relayers are credited to the end wallet. Tokens that go into fobo.fun's vesting lock in the launch transaction are the creator's locked buy, not a sniper.
- **Buys, sells and transfers:** every token transfer is grouped by transaction. If the pool sent tokens out in that transaction, the wallets that ended up with them **bought**. If the pool received tokens, the wallets that gave them up **sold**. Transfers without the pool (airdrops, moves between wallets) are kept separate as **received** or **moved**, so they don't distort how much a buyer has sold.
- **Suspected linked wallets:** two wallets are linked only if they bought in the same block in 2 or more different launches, or both sniped 3 or more of the same launches. A single coincidence isn't enough. Confidence is shown as medium or high. This can point to one operator but isn't proof of common ownership, and funding sources aren't analysed yet.
- **Token decimals** are read from each token contract. If that call fails, the report says so and marks the data as unverified. (All current fobo.fun tokens use 18.)

## Stats refresh

`scripts/build_stats.mjs` precomputes price, market cap, 24h volume, change, holders and floor for every token into `stats.json`. A GitHub Actions workflow (`.github/workflows/stats.yml`) runs it every hour, and Vercel redeploys on each commit.

## Run it

It's a static site: `index.html`, `tokens.json` and `stats.json`. Serve the folder with any static host, or locally with `python -m http.server`.

Not financial advice.
