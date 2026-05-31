
import type { JupiterQuote, QuoteCurvePoint } from "./types";

const LITE_BASE = "https://lite-api.jup.ag/swap/v1/quote";
const PRO_BASE = "https://api.jup.ag/swap/v1/quote";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/**
 * SOL trade sizes (in whole SOL) we sample to build the impact curve.
 * Spans dust → whale-dump so the cascade can interpolate any wave size.
 * Kept lean (sequential, rate-limit friendly) but wide enough that
 * log-space interpolation stays accurate across the whole range.
 */
const DEFAULT_SAMPLES = [
  1, 1_000, 5_000, 10_000, 25_000, 50_000,
  100_000, 200_000, 350_000, 500_000, 1_000_000,
];

function quoteUrl(base: string, lamports: number): string {
  return `${base}?inputMint=${SOL_MINT}&outputMint=${USDC_MINT}&amount=${lamports}&slippageBps=50&restrictIntermediateTokens=true`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));


export async function quoteSolToUsdc(
  solAmount: number,
  retries = 2,
): Promise<{ effectivePrice: number; priceImpactPct: number } | null> {
  if (solAmount <= 0) return null;
  const lamports = Math.floor(solAmount * 1e9);
  const apiKey = process.env.JUPITER_API_KEY;
  const url = quoteUrl(apiKey ? PRO_BASE : LITE_BASE, lamports);

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: apiKey ? { "x-api-key": apiKey } : undefined,
      });
      if (res.status === 429) {
        if (attempt < retries) await sleep(1200 * (attempt + 1));
        continue;
      }
      if (!res.ok) return null;
      const q: JupiterQuote = await res.json();
      if (!q?.outAmount) return null;
      const outUsdc = Number(q.outAmount) / 1e6;
      const effectivePrice = outUsdc / solAmount;
      return { effectivePrice, priceImpactPct: Number(q.priceImpactPct) };
    } catch {
      if (attempt < retries) await sleep(800 * (attempt + 1));
    }
  }
  return null;
}

export async function precomputeQuoteCurve(
  samples: number[] = DEFAULT_SAMPLES,
): Promise<QuoteCurvePoint[]> {
  const raw: Array<{ solAmount: number; effectivePrice: number }> = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const q = await quoteSolToUsdc(s);
    if (q) raw.push({ solAmount: s, effectivePrice: q.effectivePrice });
    if (i < samples.length - 1) await sleep(900);
  }
  if (raw.length === 0) return [];

  raw.sort((a, b) => a.solAmount - b.solAmount);
  // Spot = realized price of the smallest (near-zero-impact) sample.
  const spot = raw[0].effectivePrice;
  if (!(spot > 0)) return [];

  return raw.map((p) => ({
    solAmount: p.solAmount,
    impactRatio: Math.min(1, Math.max(0, p.effectivePrice / spot)),
  }));
}
