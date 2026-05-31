/**
 * Spot-check our SDK-derived numbers against Kamino's public REST API
 * (api.kamino.finance). Two independent code paths — if they agree, the math is right.
 *
 * Run:  pnpm spot-check
 */

import { createSolanaRpc, address } from "@solana/kit";
import { KaminoMarket, PROGRAM_ID } from "@kamino-finance/klend-sdk";

const MAIN_MARKET = "7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF";
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const TOP_N = 3;
const TOLERANCE_PCT = 1.0;

interface ApiObligation {
  obligationAddress: string;
  state: {
    deposits: Array<{ depositReserve: string; depositedAmount: string; marketValueSf: string }>;
    borrows: Array<{
      borrowReserve: string;
      borrowedAmountSf: string;
      cumulativeBorrowRateBsf: { value: [string, string, string, string] };
    }>;
  };
}

const TWO_POW_60 = Math.pow(2, 60);

async function main() {
  const rpcUrl = process.env.HELIUS_RPC_URL;
  if (!rpcUrl) throw new Error("HELIUS_RPC_URL not set (check .env.local)");

  console.log("Loading Kamino main market...");
  const rpc = createSolanaRpc(rpcUrl);
  const market = await KaminoMarket.load(rpc, address(MAIN_MARKET), 400, PROGRAM_ID);
  if (!market) throw new Error("failed to load market");

  const solReserveObj = market.getReservesByMint(address(WSOL))[0];
  const usdcReserveObj = market.getReservesByMint(address(USDC))[0];
  if (!solReserveObj || !usdcReserveObj) throw new Error("SOL or USDC reserve not found");

  const solReserve = solReserveObj.address;
  const usdcReserve = usdcReserveObj.address;

  const slot = await rpc.getSlot().send();
  const solCollExchRate = solReserveObj.getCollateralExchangeRate().toNumber();
  const usdcBorrowRate = usdcReserveObj.getEstimatedCumulativeBorrowRate(slot, 0).toNumber();

  console.log(`SOL reserve:  ${solReserve}  (cSOL → SOL rate: ${solCollExchRate.toFixed(6)})`);
  console.log(`USDC reserve: ${usdcReserve}  (cumulative borrow rate: ${usdcBorrowRate.toFixed(6)})\n`);

  console.log("Fetching USDC borrowers (same call the app makes)...");
  const obligations = await market.getAllObligationsByBorrowedReserve(usdcReserve, slot);

  const candidates = obligations
    .map((o) => {
      const solDeps = o.getDepositsByMint(address(WSOL));
      const usdcBorrows = o.getBorrowsByMint(address(USDC));
      if (!solDeps.length || !usdcBorrows.length) return null;
      const sol = sumPositions(solDeps);
      const usdc = sumPositions(usdcBorrows);
      const totalDepUsd = o.getDepositedValue().toNumber();
      const totalBorUsd = o.getBorrowedMarketValue().toNumber();
      if (totalDepUsd > 0 && sol.usd / totalDepUsd < 0.95) return null;
      if (totalBorUsd > 0 && usdc.usd / totalBorUsd < 0.95) return null;
      const liqLtv = o.liquidationLtv().toNumber();
      if (liqLtv <= 0 || liqLtv >= 1) return null;
      const collateralSol = sol.raw / sol.factor;
      const debtUsdc = usdc.raw / usdc.factor;
      if (collateralSol < 10 || debtUsdc < 1000) return null;
      return {
        obligationAddress: o.obligationAddress.toString(),
        owner: o.state.owner.toString(),
        collateralSol,
        debtUsdc,
        liquidationLtv: liqLtv,
        liquidationPrice: debtUsdc / (collateralSol * liqLtv),
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null)
    .sort((a, b) => b.debtUsdc - a.debtUsdc)
    .slice(0, TOP_N);

  console.log(`\nTop ${TOP_N} pure SOL/USDC positions (by debt size):\n`);

  let pass = 0;
  let fail = 0;

  for (const my of candidates) {
    console.log("─".repeat(76));
    console.log(`Wallet:     ${my.owner}`);
    console.log(`Obligation: ${my.obligationAddress}`);
    console.log(`  Mine (SDK): ${my.collateralSol.toFixed(4)} SOL / $${my.debtUsdc.toFixed(2)} USDC`);
    console.log(`              liqLtv=${my.liquidationLtv.toFixed(4)} → liqPrice=$${my.liquidationPrice.toFixed(2)}`);

    const apiUrl = `https://api.kamino.finance/kamino-market/${MAIN_MARKET}/users/${my.owner}/obligations`;
    const res = await fetch(apiUrl);
    if (!res.ok) {
      console.log(`  API: HTTP ${res.status} — skipping\n`);
      fail++;
      continue;
    }
    const apiObs: ApiObligation[] = await res.json();
    const apiOb = apiObs.find((o) => o.obligationAddress === my.obligationAddress);
    if (!apiOb) {
      console.log(`  API: obligation not found (returned ${apiObs.length} for this wallet)\n`);
      fail++;
      continue;
    }

    const apiSolDep = apiOb.state.deposits.find((d) => d.depositReserve === solReserve);
    const apiUsdcBor = apiOb.state.borrows.find((b) => b.borrowReserve === usdcReserve);
    if (!apiSolDep || !apiUsdcBor) {
      console.log(`  API: missing SOL deposit or USDC borrow row\n`);
      fail++;
      continue;
    }

    // API returns raw cToken shares + a snapshot of borrow at last refresh slot.
    // To match SDK (which refreshes both), we apply:
    //   1) cToken → SOL via current collateral exchange rate
    //   2) Stale borrow → current via (currentCumRate / snapshotCumRate)
    const apiSolCTokens = Number(BigInt(apiSolDep.depositedAmount)) / 1e9;
    const apiSolAmt = apiSolCTokens / solCollExchRate;

    const apiStaleUsdc = Number(BigInt(apiUsdcBor.borrowedAmountSf)) / TWO_POW_60 / 1e6;
    const snapshotCumRate = Number(BigInt(apiUsdcBor.cumulativeBorrowRateBsf.value[0])) / TWO_POW_60;
    const accrualFactor = snapshotCumRate > 0 ? usdcBorrowRate / snapshotCumRate : 1;
    const apiUsdcAmt = apiStaleUsdc * accrualFactor;

    const solDiffPct = pctDiff(my.collateralSol, apiSolAmt);
    const usdcDiffPct = pctDiff(my.debtUsdc, apiUsdcAmt);

    console.log(`  API:        ${apiSolAmt.toFixed(4)} SOL / $${apiUsdcAmt.toFixed(2)} USDC`);
    console.log(`  Δ SOL:  ${fmtDiff(solDiffPct)} | Δ USDC: ${fmtDiff(usdcDiffPct)}`);

    const passed = Math.abs(solDiffPct) <= TOLERANCE_PCT && Math.abs(usdcDiffPct) <= TOLERANCE_PCT;
    if (passed) {
      console.log(`  ✓ PASS (both within ±${TOLERANCE_PCT}%)\n`);
      pass++;
    } else {
      console.log(`  ✗ FAIL (exceeds ±${TOLERANCE_PCT}%)\n`);
      fail++;
    }
  }

  console.log("─".repeat(76));
  console.log(`Spot-check: ${pass} passed, ${fail} failed (of ${candidates.length} checked)`);
  if (fail > 0) process.exit(1);
}

function sumPositions(ps: Array<{ amount: { toNumber(): number }; mintFactor: { toNumber(): number }; marketValueRefreshed: { toNumber(): number } }>) {
  let raw = 0,
    usd = 0,
    factor = 1;
  for (const p of ps) {
    raw += p.amount.toNumber();
    usd += p.marketValueRefreshed.toNumber();
    factor = p.mintFactor.toNumber();
  }
  return { raw, usd, factor };
}

function pctDiff(a: number, b: number): number {
  if (b === 0) return a === 0 ? 0 : Infinity;
  return ((a - b) / b) * 100;
}

function fmtDiff(pct: number): string {
  const sign = pct >= 0 ? "+" : "−";
  return `${sign}${Math.abs(pct).toFixed(3)}%`;
}

main().catch((err) => {
  console.error("spot-check failed:", err);
  process.exit(1);
});
