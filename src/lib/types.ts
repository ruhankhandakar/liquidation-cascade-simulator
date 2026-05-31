export type Protocol = "kamino" | "drift";

export interface LiqPosition {
  obligationAddress: string;
  owner: string;
  collateralSol: number;
  debtUsdc: number;
  liquidationLtv: number;
  liquidationPrice: number;
  protocol?: Protocol;
  label?: string;
}

export interface DriftPerpStats {
  longOiSol: number;
  shortOiSol: number;
  longOiUsd: number;
  maintenanceMarginRatio: number;
}

export interface CascadeWave {
  wave: number;
  triggerPrice: number;
  liquidated: LiqPosition[];
  totalSolSeized: number;
  totalDebtCleared: number;
  postWavePrice: number;
}

export interface CascadeResult {
  startPrice: number;
  finalPrice: number;
  waves: CascadeWave[];
  totalUsdLiquidated: number;
  totalPositionsLiquidated: number;
  cascadeDepth: number;
}

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  priceImpactPct: string;
  routePlan: unknown[];
}

export interface QuoteCurvePoint {
  solAmount: number;
  impactRatio: number;
}
