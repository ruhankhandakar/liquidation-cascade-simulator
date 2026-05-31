import type { LiqPosition, CascadeWave, CascadeResult, QuoteCurvePoint } from "./types";

export const MAX_WAVES = 5;

export type PriceImpactFn = (solBeingSold: number, currentPrice: number) => number;

export function simulateCascade(positions: LiqPosition[], startPrice: number, priceImpact: PriceImpactFn): CascadeResult {
  const waves: CascadeWave[] = [];
  const liquidated = new Set<string>();
  let currentPrice = startPrice;

  for (let waveIdx = 1; waveIdx <= MAX_WAVES; waveIdx++) {
    const newlyLiquidated: LiqPosition[] = [];
    let solSeized = 0;
    let debtCleared = 0;

    for (const p of positions) {
      if (liquidated.has(p.obligationAddress)) continue;
      if (p.liquidationPrice >= currentPrice && p.liquidationPrice > 0) {
        newlyLiquidated.push(p);
        liquidated.add(p.obligationAddress);
        solSeized += p.collateralSol;
        debtCleared += p.debtUsdc;
      }
    }

    if (newlyLiquidated.length === 0) break;

    const postWavePrice = solSeized > 0 ? priceImpact(solSeized, currentPrice) : currentPrice;

    waves.push({
      wave: waveIdx,
      triggerPrice: currentPrice,
      liquidated: newlyLiquidated,
      totalSolSeized: solSeized,
      totalDebtCleared: debtCleared,
      postWavePrice,
    });

    if (postWavePrice >= currentPrice) break;
    currentPrice = postWavePrice;
  }

  const totalUsdLiquidated = waves.reduce((s, w) => s + w.totalDebtCleared, 0);
  const totalPositionsLiquidated = waves.reduce((s, w) => s + w.liquidated.length, 0);

  return {
    startPrice,
    finalPrice: currentPrice,
    waves,
    totalUsdLiquidated,
    totalPositionsLiquidated,
    cascadeDepth: waves.length,
  };
}

export function priceImpactFromCurve(curve: QuoteCurvePoint[]): PriceImpactFn {
  if (curve.length === 0) return testPriceImpact;

  const ratioFor = (solBeingSold: number): number => {
    if (solBeingSold <= curve[0].solAmount) return curve[0].impactRatio;
    if (solBeingSold >= curve[curve.length - 1].solAmount) {
      return curve[curve.length - 1].impactRatio;
    }
    for (let i = 0; i < curve.length - 1; i++) {
      const a = curve[i];
      const b = curve[i + 1];
      if (solBeingSold >= a.solAmount && solBeingSold <= b.solAmount) {
        const t =
          (Math.log(solBeingSold) - Math.log(a.solAmount)) /
          (Math.log(b.solAmount) - Math.log(a.solAmount));
        return a.impactRatio + t * (b.impactRatio - a.impactRatio);
      }
    }
    return 1;
  };

  return (solBeingSold, currentPrice) => {
    if (solBeingSold <= 0) return currentPrice;
    const ratio = ratioFor(solBeingSold);
    return Math.min(currentPrice, currentPrice * ratio);
  };
}


export function testPriceImpact(solBeingSold: number, currentPrice: number): number {
  const valueUsd = solBeingSold * currentPrice;
  const impactPct = (valueUsd / 100_000) * 0.0005;
  return currentPrice * (1 - Math.min(impactPct, 0.5));
}
