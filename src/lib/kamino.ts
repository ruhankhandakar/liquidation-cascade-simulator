import "server-only";
import { createSolanaRpc, address, type Address } from "@solana/kit";
import { KaminoMarket, PROGRAM_ID, type KaminoObligation, type Position as KaminoPosition } from "@kamino-finance/klend-sdk";
import type { LiqPosition } from "./types";

export const KAMINO_MAIN_MARKET = "7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF";
const WSOL_MINT = "So11111111111111111111111111111111111111112" as const;
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as const;

const MIN_DEBT_USD = 100;
const MIN_COLLATERAL_SOL = 0.5;

const RECENT_SLOT_DURATION_MS = 400;

export function computeLiquidationPrice(collateralSol: number, debtUsdc: number, liquidationLtv: number): number {
  if (collateralSol <= 0 || liquidationLtv <= 0) return 0;
  return debtUsdc / (collateralSol * liquidationLtv);
}

function sumPositions(positions: KaminoPosition[]): { rawAmount: number; usd: number; mintFactor: number } {
  let rawAmount = 0;
  let usd = 0;
  let mintFactor = 1;
  for (const p of positions) {
    rawAmount += p.amount.toNumber();
    usd += p.marketValueRefreshed.toNumber();
    mintFactor = p.mintFactor.toNumber();
  }
  return { rawAmount, usd, mintFactor };
}

function toLiqPosition(o: KaminoObligation): LiqPosition | null {
  const solDeposits = o.getDepositsByMint(address(WSOL_MINT));
  const usdcBorrows = o.getBorrowsByMint(address(USDC_MINT));

  if (solDeposits.length === 0 || usdcBorrows.length === 0) return null;

  const sol = sumPositions(solDeposits);
  const usdc = sumPositions(usdcBorrows);

  const collateralSol = sol.rawAmount / sol.mintFactor;
  const debtUsdc = usdc.rawAmount / usdc.mintFactor;

  if (collateralSol < MIN_COLLATERAL_SOL || debtUsdc < MIN_DEBT_USD) return null;

  const totalDepositsUsd = o.getDepositedValue().toNumber();
  const totalBorrowsUsd = o.getBorrowedMarketValue().toNumber();
  if (totalDepositsUsd > 0 && sol.usd / totalDepositsUsd < 0.95) return null;
  if (totalBorrowsUsd > 0 && usdc.usd / totalBorrowsUsd < 0.95) return null;

  const liquidationLtv = o.liquidationLtv().toNumber();
  if (liquidationLtv <= 0 || liquidationLtv >= 1) return null;

  return {
    obligationAddress: o.obligationAddress.toString(),
    owner: o.state.owner.toString(),
    collateralSol,
    debtUsdc,
    liquidationLtv,
    liquidationPrice: computeLiquidationPrice(collateralSol, debtUsdc, liquidationLtv),
    protocol: "kamino",
  };
}

export async function fetchAllKaminoSolUsdcPositions(): Promise<LiqPosition[]> {
  const rpcUrl = process.env.HELIUS_RPC_URL;
  if (!rpcUrl) {
    console.warn("[kamino] HELIUS_RPC_URL not set; returning empty positions");
    return [];
  }

  try {
    const rpc = createSolanaRpc(rpcUrl);
    const marketAddress = address(KAMINO_MAIN_MARKET);
    const programId = PROGRAM_ID;

    const market = await KaminoMarket.load(rpc, marketAddress, RECENT_SLOT_DURATION_MS, programId);
    if (!market) {
      console.error("[kamino] failed to load main market");
      return [];
    }

    const usdcReserves = market.getReservesByMint(address(USDC_MINT));
    const usdcReserve = usdcReserves[0];
    if (!usdcReserve) {
      console.error("[kamino] no USDC reserve found in main market");
      return [];
    }

    const slot = await rpc.getSlot().send();
    const t0 = Date.now();

    const obligations = await market.getAllObligationsByBorrowedReserve(usdcReserve.address, slot);
    const fetchMs = Date.now() - t0;

    const positions: LiqPosition[] = [];
    let parseErrors = 0;
    for (const o of obligations) {
      try {
        const p = toLiqPosition(o);
        if (p) positions.push(p);
      } catch {
        parseErrors++;
      }
    }

    console.log(`[kamino] fetched ${obligations.length} USDC borrowers in ${fetchMs}ms, ${parseErrors} parse errors, ${positions.length} pure SOL/USDC positions`);
    positions.sort((a, b) => b.liquidationPrice - a.liquidationPrice);
    return positions;
  } catch (err) {
    console.error("[kamino] fetch failed:", err);
    return [];
  }
}

export function mockPositions(currentSolPrice: number): LiqPosition[] {
  const baseRatio = currentSolPrice * 0.8;
  const seed = [
    { sol: 1000, debtPct: 0.85 },
    { sol: 500, debtPct: 0.78 },
    { sol: 250, debtPct: 0.72 },
    { sol: 5000, debtPct: 0.82 },
    { sol: 100, debtPct: 0.88 },
    { sol: 2500, debtPct: 0.80 },
    { sol: 800, debtPct: 0.65 },
    { sol: 1500, debtPct: 0.92 },
    { sol: 300, debtPct: 0.75 },
    { sol: 10000, debtPct: 0.83 },
    { sol: 1800, debtPct: 0.70 },
    { sol: 420, debtPct: 0.69 },
  ];
  const LTV = 0.85;
  return seed.map((p, i) => {
    const debt = p.sol * baseRatio * p.debtPct;
    return {
      obligationAddress: `Mock${i.toString().padStart(2, "0")}${"a".repeat(40)}`,
      owner: `Wallet${i.toString().padStart(2, "0")}${"b".repeat(38)}`,
      collateralSol: p.sol,
      debtUsdc: debt,
      liquidationLtv: LTV,
      liquidationPrice: computeLiquidationPrice(p.sol, debt, LTV),
      protocol: "kamino" as const,
    };
  });
}
