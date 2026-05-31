# Liquidation Cascade Simulator

**Drag a SOL price slider and watch — live, on real on-chain data — how far a SOL crash would cascade across Solana's two biggest leverage venues: Kamino lending and Drift perps.**

🔗 **Live demo:** _add your Vercel URL here_

> Capstone submission for the Superteam India Solana Fellowship (2026).

---

## TL;DR

Thousands of positions on Solana are one price move away from liquidation. When SOL falls, a batch of them liquidate and their collateral is **dumped on the market**, which pushes SOL **lower**, which triggers the **next** batch — a chain reaction.

This is the first tool that simulates that **cross-protocol cascade** end to end. Drag SOL's price down and instantly see who gets liquidated, how much SOL is force-sold, how far the price spirals, and how Kamino loans and Drift perp longs amplify each other.

## The problem

- **The risk is invisible.** Liquidation data lives in separate on-chain programs (Kamino, Drift) with no shared view. No website or terminal shows the combined picture.
- **The risk is cross-protocol.** A single SOL crash liquidates Kamino borrowers *and* Drift perp longs at once — both dumping SOL into the *same* liquidity. A single-protocol dashboard understates the danger.
- **The damage is recursive.** Anyone can compute one position's liquidation price. Almost nobody models the feedback loop where liquidations *cause* more liquidations.

## How it works

1. **Fetch live positions.** ~1,600 SOL-collateral / USDC-debt loans from Kamino's main market, plus Drift's live SOL-PERP open interest.
2. **You set a price.** Drag the slider (or hit **Replay crash** for an animated −45%).
3. **Wave 1.** Every position whose liquidation price is now underwater gets liquidated.
4. **Price impact.** The total SOL seized is sold into the market — priced with **live Jupiter quotes** — which moves the effective SOL price down.
5. **Wave 2…N.** The lower price triggers the next wave. Repeat until the cascade settles.

The recursive step (4 → 5) is the core idea: it turns isolated liquidations into a systemic event.

## Features

- **Market fragility gauge** — Calm / Elevated / **Fragile**, plus the nearest "danger cliff" (the price drop that triggers the next big cluster).
- **Cross-protocol cascade** — Kamino loans and Drift SOL-PERP longs liquidate into the same book; a toggle turns the perp layer on/off to isolate its impact.
- **Cascade waves** — color-coded, showing which Kamino loans and which Drift leverage tiers liquidate in each wave and how much SOL is sold.
- **Cumulative-liquidations chart** — total $ wiped out at every price level, with danger cliffs annotated.
- **Top positions at risk** — real wallets (click to copy, or open in Solscan).
- **Crash Replay** — one-click −45% flash-crash animation.

## Built on live, verifiable data

| Source | What it provides | How |
| --- | --- | --- |
| **Kamino** (`@kamino-finance/klend-sdk`) | ~1,600 live SOL/USDC loans + liquidation prices | `getProgramAccounts` via Helius |
| **Drift** (`@drift-labs/sdk`) | Live SOL-PERP open interest + maintenance margin | on-chain market account |
| **Jupiter** (`lite-api.jup.ag`) | Real price impact of selling SOL | live quote curve |
| **Pyth** (Hermes) | Live SOL/USD spot price | public price feed |

> The Drift layer reads Drift's **real** total long open interest and maintenance margin, then models it across 2–20× leverage tiers (each liquidates at a known price below entry). It's a transparent decomposition of real aggregate data — labeled as such in the UI.

## Verified against Kamino's own API

Don't trust the numbers — verify them. `pnpm spot-check` queries Kamino's public REST API (`api.kamino.finance`) for the top positions, applies the same cToken-exchange-rate and borrow-rate-accrual conversions the SDK does, and diffs against our output. **Two independent code paths reading the same on-chain state.**

```bash
pnpm spot-check
```

Latest run — 3 of 3 passed, collateral and debt match to 6 decimals:

```
Wallet     HPeWwFiVqDJVBMFSH4PfSvbWoUqevV8FEW3X4jCgycfh
  Mine     35,668.1886 SOL  /  $1,736,337.68 USDC  →  liqPrice $64.91
  API      35,668.1859 SOL  /  $1,736,337.68 USDC
  Δ        ±0.000% SOL  |  ±0.000% USDC                   ✓ PASS

Wallet     GCaxxYnvzYttYR81dYtqgk7gU63ygciBLkV9MZi8X9mF
  Mine     29,075.9108 SOL  /    $824,324.70 USDC  →  liqPrice $37.80
  API      29,075.9086 SOL  /    $824,324.70 USDC
  Δ        ±0.000% SOL  |  ±0.000% USDC                   ✓ PASS

Wallet     9b8sXG3cutNnVmFd8v9Un2tcW3X5CkBKjG3FBudGWp3U
  Mine     12,894.2149 SOL  /    $533,856.90 USDC  →  liqPrice $55.20
  API      12,894.2139 SOL  /    $533,856.90 USDC
  Δ        ±0.000% SOL  |  ±0.000% USDC                   ✓ PASS
```

## Architecture

```mermaid
flowchart LR
  U[User drags slider / ▶ Replay] --> P[Simulated SOL price]
  P --> CE[Cascade Engine<br/>recursive waves]
  K[Kamino klend-sdk<br/>getProgramAccounts] -->|~1600 live SOL/USDC loans| CE
  D[Drift SDK<br/>live SOL-PERP open interest] -->|modeled 2–20x leverage tiers| CE
  CE -->|wave 1: who liquidates?| L1[Liquidated positions]
  L1 -->|total SOL seized| JQ[Jupiter Quote API<br/>lite-api.jup.ag]
  JQ -->|impact ratio → post-dump price| CE
  CE -->|wave 2..N until stable| L2[Cascade]
  CE --> UI[UI: gauge + waves + chart + table]
  PY[Pyth Hermes] -->|live SOL price| UI
```

The Kamino fetch, Drift fetch, and Jupiter impact curve all run **server-side** (in a Server Component), so the Helius RPC key never reaches the browser; the cascade math then runs instantly on the client as you drag.

## Tech stack

- **Next.js 16** (app router, Server Components + ISR) + React 19 + TypeScript
- **Tailwind 4** + Radix Slider + **framer-motion**
- **@solana/kit** + **@kamino-finance/klend-sdk** — live Kamino obligations
- **@drift-labs/sdk** + **@solana/web3.js** — live Drift SOL-PERP open interest
- **@pythnetwork/hermes-client** — live SOL price
- **Jupiter Quote API** (`lite-api.jup.ag`, no SDK) — live price impact
- **Recharts** — cumulative-liquidations chart

## Run locally

```bash
pnpm install
cp .env.local.example .env.local   # then set HELIUS_RPC_URL
pnpm dev
```

Open http://localhost:3000. First load takes ~20s (it fetches live Kamino + Drift + Jupiter data); after that it's cached for 5 minutes.

### Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `HELIUS_RPC_URL` | ✅ | Mainnet RPC; used by Kamino + Drift. Get one at [dev.helius.xyz](https://dev.helius.xyz/). |
| `JUPITER_API_KEY` | optional | Jupiter pro endpoint for higher rate limits. Falls back to the free keyless `lite-api.jup.ag`. |

No `NEXT_PUBLIC_*` variables — everything runs server-side, so no secret reaches the browser.

## Deploy (Vercel)

```bash
pnpm dlx vercel link
pnpm dlx vercel env add HELIUS_RPC_URL production
pnpm dlx vercel --prod
```

The page uses ISR (`revalidate = 300`), so the live fetches only re-run every 5 minutes; `maxDuration = 60` covers cold-cache loads.

## License

MIT.
