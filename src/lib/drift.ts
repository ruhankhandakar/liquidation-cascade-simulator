import "server-only";
import type { LiqPosition, DriftPerpStats } from "./types";

// Real mainnet SOL-PERP market account (perp market index 0).
const SOL_PERP_MARKET = "8UJgxaiQx5nTrdDgph5FiahMmzduuLTLf5WmsPegYA6W";


const LEVERAGE_TIERS: Array<{ leverage: number; weight: number }> = [
  { leverage: 2, weight: 0.15 },
  { leverage: 3, weight: 0.2 },
  { leverage: 5, weight: 0.25 },
  { leverage: 10, weight: 0.25 },
  { leverage: 20, weight: 0.15 },
];

function buildPerpTiers(longOiSol: number, price: number, mMaint: number): LiqPosition[] {
  if (longOiSol <= 0 || price <= 0) return [];
  return LEVERAGE_TIERS.map((t) => {
    const sol = longOiSol * t.weight;
    // Fraction below entry at which an isolated long is liquidated.
    const dropToLiq = Math.max(0.005, 1 / t.leverage - mMaint);
    const liquidationPrice = price * (1 - dropToLiq);
    return {
      obligationAddress: `drift-solperp-${t.leverage}x`,
      owner: `Drift SOL-PERP · ${t.leverage}× longs`,
      collateralSol: sol,
      debtUsdc: sol * price,
      liquidationLtv: 0,
      liquidationPrice,
      protocol: "drift" as const,
      label: `${t.leverage}× leverage`,
    };
  });
}

export async function fetchDriftSolPerp(
  currentSolPrice: number,
): Promise<{ positions: LiqPosition[]; stats: DriftPerpStats | null }> {
  const rpcUrl = process.env.HELIUS_RPC_URL;
  if (!rpcUrl) return { positions: [], stats: null };

  try {
    const { Connection, Keypair, PublicKey } = await import("@solana/web3.js");
    const sdk = await import("@drift-labs/sdk");
    const { DriftClient, Wallet, BASE_PRECISION, convertToNumber, DRIFT_PROGRAM_ID } = sdk;

    const connection = new Connection(rpcUrl, "confirmed");
    const wallet = new Wallet(Keypair.generate());
    const programId = new PublicKey(DRIFT_PROGRAM_ID);

    // Construct (do NOT subscribe) purely to borrow the account coder.
    const driftClient = new DriftClient({
      connection,
      wallet,
      env: "mainnet-beta",
      programID: programId,
      perpMarketIndexes: [0],
      spotMarketIndexes: [0],
      accountSubscription: { type: "websocket" },
    });

    const ai = await connection.getAccountInfo(new PublicKey(SOL_PERP_MARKET));
    if (!ai) {
      console.warn("[drift] SOL-PERP market account not found");
      return { positions: [], stats: null };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const coder: any = driftClient.program.coder;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let m: any;
    try {
      m = coder.accounts.decode("PerpMarket", ai.data);
    } catch {
      m = coder.accounts.decode("perpMarket", ai.data);
    }

    const longOiSol = Math.abs(convertToNumber(m.amm.baseAssetAmountLong, BASE_PRECISION));
    const shortOiSol = Math.abs(convertToNumber(m.amm.baseAssetAmountShort, BASE_PRECISION));
    const maintenanceMarginRatio = (Number(m.marginRatioMaintenance) || 300) / 10_000;

    const positions = buildPerpTiers(longOiSol, currentSolPrice, maintenanceMarginRatio);

    console.log(
      `[drift] SOL-PERP long OI ${longOiSol.toFixed(0)} SOL (~$${(longOiSol * currentSolPrice / 1e6).toFixed(1)}M), maint ${(maintenanceMarginRatio * 100).toFixed(1)}% → ${positions.length} modeled tiers`,
    );

    return {
      positions,
      stats: {
        longOiSol,
        shortOiSol,
        longOiUsd: longOiSol * currentSolPrice,
        maintenanceMarginRatio,
      },
    };
  } catch (err) {
    console.error("[drift] fetch failed:", err);
    return { positions: [], stats: null };
  }
}
