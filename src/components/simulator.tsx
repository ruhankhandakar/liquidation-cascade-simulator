"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Area, AreaChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Slider } from "@/components/ui/slider";
import { Card, CardHeader, CardTitle, CardValue } from "@/components/ui/card";
import { fmtUsd, shortAddr } from "@/lib/utils";
import { priceImpactFromCurve, simulateCascade, testPriceImpact } from "@/lib/cascade";
import type { LiqPosition, QuoteCurvePoint, DriftPerpStats } from "@/lib/types";

const WAVE_COLORS = ["#3b82f6", "#f59e0b", "#ef4444", "#b91c1c", "#7f1d1d"];

interface Props {
  kaminoPositions: LiqPosition[];
  driftPositions: LiqPosition[];
  driftStats: DriftPerpStats | null;
  currentSolPrice: number;
  usingMock: boolean;
  curve: QuoteCurvePoint[];
}

export function Simulator({
  kaminoPositions,
  driftPositions,
  driftStats,
  currentSolPrice,
  usingMock,
  curve,
}: Props) {
  const [simulatedPrice, setSimulatedPrice] = useState<number>(currentSolPrice);
  const hasDrift = driftPositions.length > 0;
  const [includeDrift, setIncludeDrift] = useState<boolean>(hasDrift);
  const liveCurve = curve.length > 0;

  const positions = useMemo(
    () => (includeDrift ? [...kaminoPositions, ...driftPositions] : kaminoPositions),
    [includeDrift, kaminoPositions, driftPositions],
  );

  const priceImpact = useMemo(
    () => (liveCurve ? priceImpactFromCurve(curve) : testPriceImpact),
    [curve, liveCurve],
  );

  const result = useMemo(
    () => simulateCascade(positions, simulatedPrice, priceImpact),
    [positions, simulatedPrice, priceImpact],
  );

  const split = useMemo(() => {
    let kamino = 0;
    let drift = 0;
    for (const w of result.waves) {
      for (const p of w.liquidated) {
        if (p.protocol === "drift") drift += p.debtUsdc;
        else kamino += p.debtUsdc;
      }
    }
    return { kamino, drift };
  }, [result]);

  const priceMin = currentSolPrice * 0.4;
  const priceMax = currentSolPrice * 1.2;
  const priceRange = priceMax - priceMin;
  const dropPct = ((currentSolPrice - simulatedPrice) / currentSolPrice) * 100;

  const chartData = useMemo(() => buildChartData(positions, priceMin, currentSolPrice, priceImpact), [positions, priceMin, currentSolPrice, priceImpact]);
  const dangerCliffs = useMemo(() => findDangerCliffs(chartData), [chartData]);
  const fragility = useMemo(
    () => computeFragility(chartData, currentSolPrice),
    [chartData, currentSolPrice],
  );

  // ---- Crash Replay: animate the slider down to a -45% crash ----
  const rafRef = useRef<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const stopReplay = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    setIsPlaying(false);
  }, []);

  const playCrash = useCallback(() => {
    if (isPlaying) {
      stopReplay();
      return;
    }
    const from = currentSolPrice;
    const to = currentSolPrice * 0.55; // a -45% flash crash
    const duration = 3800;
    const start = performance.now();
    setIsPlaying(true);
    setSimulatedPrice(from);
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // easeInOutCubic — calm, then violent, then settle
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      setSimulatedPrice(from + (to - from) * eased);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        stopReplay();
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [isPlaying, currentSolPrice, stopReplay]);

  useEffect(() => () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
  }, []);

  const resetPrice = useCallback(() => {
    stopReplay();
    setSimulatedPrice(currentSolPrice);
  }, [stopReplay, currentSolPrice]);

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-10">
      <header className="mb-8 sm:mb-10">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Liquidation Cascade Simulator
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          Drag the SOL price. Watch positions liquidate in waves.
        </p>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-600">
          <span>
            Live SOL/USD&nbsp;
            <span className="text-zinc-300 tabular-nums">${currentSolPrice.toFixed(2)}</span>
          </span>
          <span className="text-zinc-700">·</span>
          <span className={usingMock ? "text-amber-500" : "text-zinc-500"}>
            {kaminoPositions.length} Kamino SOL/USDC loans {usingMock ? "(MOCK — set HELIUS_RPC_URL)" : ""}
          </span>
          {hasDrift && driftStats && (
            <>
              <span className="text-zinc-700">·</span>
              <span className="text-violet-400/80">
                Drift SOL-PERP {Math.round(driftStats.longOiSol).toLocaleString("en-US")} SOL long OI ({fmtUsd(driftStats.longOiUsd)})
              </span>
            </>
          )}
          <span className="text-zinc-700">·</span>
          <span className={liveCurve ? "text-emerald-500/80" : "text-amber-500"}>
            {liveCurve
              ? `Jupiter live impact (${curve.length} samples)`
              : "Jupiter unavailable — approx. impact model"}
          </span>
        </p>
      </header>

      <FragilityGauge fragility={fragility} currentSolPrice={currentSolPrice} />

      <Card className="mb-6">
        <div className="mb-3 flex items-center justify-between gap-3">
          <span className="text-xs uppercase tracking-wider text-zinc-500">Simulated SOL Price</span>
          <div className="flex items-center gap-2">
            <span className="text-xl font-semibold tabular-nums sm:text-2xl">
              ${simulatedPrice.toFixed(2)}
              <span className={`ml-3 text-sm font-normal ${dropPct > 0.05 ? "text-red-400" : "text-emerald-400"}`}>
                {dropPct > 0 ? "−" : "+"}
                {Math.abs(dropPct).toFixed(1)}%
              </span>
            </span>
          </div>
        </div>
        <div className="mb-4 flex items-center gap-2">
          <button
            type="button"
            onClick={playCrash}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              isPlaying
                ? "bg-red-500/15 text-red-300 hover:bg-red-500/25"
                : "bg-zinc-100 text-zinc-900 hover:bg-white"
            }`}
          >
            {isPlaying ? (
              <>
                <span className="h-2 w-2 rounded-[1px] bg-red-400" /> Stop
              </>
            ) : (
              <>
                <span className="border-y-[5px] border-l-[8px] border-y-transparent border-l-zinc-900" />
                Replay crash (−45%)
              </>
            )}
          </button>
          <button
            type="button"
            onClick={resetPrice}
            className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            Reset
          </button>
          {hasDrift && (
            <button
              type="button"
              onClick={() => setIncludeDrift((v) => !v)}
              aria-pressed={includeDrift}
              className={`ml-auto inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                includeDrift
                  ? "border-violet-500/40 bg-violet-500/15 text-violet-300"
                  : "border-zinc-700 text-zinc-400 hover:text-zinc-200"
              }`}
              title="Include Drift SOL-PERP liquidations in the cascade"
            >
              <span className={`h-2 w-2 rounded-full ${includeDrift ? "bg-violet-400" : "bg-zinc-600"}`} />
              Drift perps {includeDrift ? "on" : "off"}
            </button>
          )}
        </div>
        <Slider
          min={priceMin}
          max={priceMax}
          step={priceRange / 200}
          value={[simulatedPrice]}
          disabled={isPlaying}
          onValueChange={(v) => setSimulatedPrice(v[0])}
        />
        <div className="mt-2 flex justify-between text-xs text-zinc-600 tabular-nums">
          <span>${priceMin.toFixed(0)}</span>
          <span>${currentSolPrice.toFixed(0)} (current)</span>
          <span>${priceMax.toFixed(0)}</span>
        </div>
        {includeDrift && hasDrift && driftStats && (
          <p className="mt-3 text-xs text-zinc-600">
            <span className="text-violet-400/80">Drift layer:</span> live SOL-PERP long OI
            ({Math.round(driftStats.longOiSol).toLocaleString("en-US")} SOL) modeled across 2–20× leverage tiers at{" "}
            {(driftStats.maintenanceMarginRatio * 100).toFixed(1)}% maintenance margin. Perp longs that liquidate sell SOL into the same book.
          </p>
        )}
      </Card>

      <section className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle>Total Liquidated</CardTitle>
          </CardHeader>
          <CardValue>{fmtUsd(result.totalUsdLiquidated)}</CardValue>
          {includeDrift && hasDrift ? (
            <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-zinc-500">
              <span className="text-sky-400/80">Kamino {fmtUsd(split.kamino)}</span>
              <span className="text-violet-400/80">Drift {fmtUsd(split.drift)}</span>
            </p>
          ) : (
            <p className="mt-1 text-xs text-zinc-500">{result.totalPositionsLiquidated} positions</p>
          )}
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Cascade Depth</CardTitle>
          </CardHeader>
          <CardValue>
            <span className={`wave-${Math.min(Math.max(result.cascadeDepth, 1), 5)}`}>
              {result.cascadeDepth}
            </span>
          </CardValue>
          <p className="mt-1 text-xs text-zinc-500">wave{result.cascadeDepth === 1 ? "" : "s"}</p>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Final SOL Price</CardTitle>
          </CardHeader>
          <CardValue>${result.finalPrice.toFixed(2)}</CardValue>
          <p className="mt-1 text-xs text-zinc-500">post-cascade</p>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Total Drop</CardTitle>
          </CardHeader>
          <CardValue>
            {result.startPrice > 0
              ? `${(((result.startPrice - result.finalPrice) / result.startPrice) * 100).toFixed(1)}%`
              : "0%"}
          </CardValue>
          <p className="mt-1 text-xs text-zinc-500">price impact</p>
        </Card>
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-xs uppercase tracking-wider text-zinc-500">
          Cumulative $ Liquidated by SOL Price
        </h2>
        <Card className="p-3 sm:p-4">
          <div className="h-56 sm:h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 10, right: 12, left: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="liqFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ef4444" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#ef4444" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis
                  dataKey="price"
                  type="number"
                  domain={[priceMin, currentSolPrice]}
                  tickFormatter={(p) => `$${Math.round(Number(p))}`}
                  tick={{ fill: "#71717a", fontSize: 11 }}
                  stroke="#27272a"
                />
                <YAxis
                  tickFormatter={(v) => fmtUsd(Number(v))}
                  tick={{ fill: "#71717a", fontSize: 11 }}
                  stroke="#27272a"
                  width={64}
                />
                <Tooltip
                  contentStyle={{
                    background: "#18181b",
                    border: "1px solid #3f3f46",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  labelFormatter={(p) => `SOL @ $${Number(p).toFixed(2)}`}
                  formatter={(v) => [fmtUsd(Number(v ?? 0)), "liquidated"]}
                />
                <ReferenceLine
                  x={simulatedPrice}
                  stroke="#fafafa"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  label={{
                    value: "you are here",
                    position: "top",
                    fill: "#fafafa",
                    fontSize: 10,
                  }}
                />
                {dangerCliffs.map((cliff) => (
                  <ReferenceLine
                    key={cliff.price}
                    x={cliff.price}
                    stroke="#ef4444"
                    strokeOpacity={0.5}
                    strokeDasharray="2 4"
                    label={{
                      value: fmtUsd(cliff.deltaUsd),
                      position: "insideTopLeft",
                      fill: "#ef4444",
                      fontSize: 10,
                    }}
                  />
                ))}
                <Area
                  type="monotone"
                  dataKey="liquidatedUsd"
                  stroke="#ef4444"
                  strokeWidth={2}
                  fill="url(#liqFill)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 px-1 text-xs text-zinc-600">
            Red dashed lines mark <span className="text-red-400">danger cliffs</span> — price levels where a large cluster of positions liquidates at once.
          </p>
        </Card>
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-xs uppercase tracking-wider text-zinc-500">Waves</h2>
        <AnimatePresence mode="popLayout">
          {result.waves.length === 0 ? (
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-sm text-zinc-500"
            >
              No liquidations at this price. Drag the slider lower.
            </motion.p>
          ) : (
            <div className="space-y-3">
              {result.waves.map((wave) => {
                const idx = Math.min(wave.wave, 5) - 1;
                const driftTiers = wave.liquidated.filter((p) => p.protocol === "drift");
                const kaminoCount = wave.liquidated.length - driftTiers.length;
                return (
                  <motion.div
                    key={wave.wave}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    transition={{ type: "spring", stiffness: 260, damping: 22, delay: wave.wave * 0.04 }}
                  >
                    <Card className="border-l-4 p-4" style={{ borderLeftColor: WAVE_COLORS[idx] }}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <span className={`wave-${wave.wave} font-mono text-xs uppercase tracking-wider`}>
                            Wave {wave.wave}
                          </span>
                          <span className="ml-3 text-sm text-zinc-400 tabular-nums">
                            ${wave.triggerPrice.toFixed(2)} → ${wave.postWavePrice.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-right text-sm">
                          <span className="text-zinc-300 tabular-nums">{fmtUsd(wave.totalDebtCleared)}</span>{" "}
                          <span className="text-zinc-600">· {Math.round(wave.totalSolSeized).toLocaleString("en-US")} SOL sold</span>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2 text-xs">
                        {kaminoCount > 0 && (
                          <span className="rounded-full bg-sky-950/50 px-2 py-0.5 text-sky-300">
                            {kaminoCount} Kamino loan{kaminoCount === 1 ? "" : "s"}
                          </span>
                        )}
                        {driftTiers.map((p) => (
                          <span key={p.obligationAddress} className="rounded-full bg-violet-950/50 px-2 py-0.5 text-violet-300">
                            Drift {p.label}
                          </span>
                        ))}
                      </div>
                    </Card>
                  </motion.div>
                );
              })}
            </div>
          )}
        </AnimatePresence>
      </section>

      <section>
        <h2 className="mb-3 text-xs uppercase tracking-wider text-zinc-500">
          Top 10 at Risk {includeDrift && hasDrift ? "(Kamino loans + Drift perp tiers)" : "(Kamino loans)"}
        </h2>
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-800 text-left text-xs uppercase tracking-wider text-zinc-500">
                  <th className="px-4 py-3 font-medium">Wallet</th>
                  <th className="px-4 py-3 font-medium">Collateral</th>
                  <th className="px-4 py-3 font-medium">Debt</th>
                  <th className="px-4 py-3 font-medium">Liq Price</th>
                  <th className="px-4 py-3 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {[...positions]
                  .sort((a, b) => b.liquidationPrice - a.liquidationPrice)
                  .slice(0, 10)
                  .map((p) => {
                    const isLiq = p.liquidationPrice >= simulatedPrice;
                    const isDrift = p.protocol === "drift";
                    return (
                      <tr key={p.obligationAddress} className="border-b border-zinc-800/50 last:border-0 tabular-nums">
                        <td className="px-4 py-3">
                          {isDrift ? (
                            <span className="inline-flex items-center gap-2">
                              <span className="rounded bg-violet-950/60 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-violet-300">perp</span>
                              <span className="text-zinc-300">{p.owner}</span>
                            </span>
                          ) : (
                            <WalletCell address={p.owner} />
                          )}
                        </td>
                        <td className="px-4 py-3 text-zinc-300">{p.collateralSol.toLocaleString("en-US", { maximumFractionDigits: 1 })} SOL</td>
                        <td className="px-4 py-3 text-zinc-300">{fmtUsd(p.debtUsdc)}</td>
                        <td className="px-4 py-3 text-zinc-300">${p.liquidationPrice.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right">
                          {isLiq ? (
                            <span className="rounded-full bg-red-950/50 px-2 py-0.5 text-xs text-red-400">LIQUIDATED</span>
                          ) : (
                            <span className="rounded-full bg-emerald-950/50 px-2 py-0.5 text-xs text-emerald-400">safe</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </Card>
      </section>

      <footer className="mt-12 border-t border-zinc-800 pt-6 text-xs text-zinc-600">
        Built for the Superteam India Solana Fellowship capstone · Kamino · Drift · Pyth · Jupiter
      </footer>
    </main>
  );
}

function WalletCell({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // clipboard blocked — fall through to solscan link
    }
  };
  return (
    <span className="group inline-flex items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        title={`Click to copy · ${address}`}
        className="cursor-pointer rounded font-mono text-xs text-zinc-400 transition-colors hover:text-zinc-100"
      >
        {copied ? <span className="text-emerald-400">copied</span> : shortAddr(address)}
      </button>
      <a
        href={`https://solscan.io/account/${address}`}
        target="_blank"
        rel="noopener noreferrer"
        title="View on Solscan"
        className="text-zinc-700 opacity-0 transition-opacity hover:text-zinc-300 group-hover:opacity-100"
      >
        ↗
      </a>
    </span>
  );
}

interface Fragility {
  totalAtRisk: number;
  drainPct: number;
  nearestCliffPrice: number | null;
  nearestCliffDropPct: number | null;
  nearestCliffUsd: number | null;
  level: "calm" | "elevated" | "fragile";
}

function computeFragility(data: ChartPoint[], currentPrice: number): Fragility {
  const totalAtRisk = data.length ? data[0].liquidatedUsd : 0;
  const drainPct = currentPrice > 0 && data.length ? ((currentPrice - data[0].price) / currentPrice) * 100 : 0;

  // Steepest cluster = the single largest jump in liquidations as price *falls*.
  // data is ascending by price, so the extra debt cleared when price drops from
  // data[j+1] to data[j] is data[j].liq - data[j+1].liq. Always surfaced (no
  // fixed $ threshold) so the gauge stays meaningful no matter how deep
  // liquidity is.
  let nearestCliffPrice: number | null = null;
  let nearestCliffUsd: number | null = null;
  let maxDelta = 0;
  for (let j = 0; j < data.length - 1; j++) {
    if (data[j].price >= currentPrice) continue;
    const delta = data[j].liquidatedUsd - data[j + 1].liquidatedUsd;
    if (delta > maxDelta) {
      maxDelta = delta;
      nearestCliffPrice = data[j].price;
      nearestCliffUsd = delta;
    }
  }
  const nearestCliffDropPct =
    nearestCliffPrice != null && currentPrice > 0
      ? ((currentPrice - nearestCliffPrice) / currentPrice) * 100
      : null;

  // Level = how violent the crash is to wipe out a quarter of all at-risk debt.
  const quarter = totalAtRisk * 0.25;
  let dropTo25: number | null = null;
  for (let i = data.length - 1; i >= 0; i--) {
    if (data[i].liquidatedUsd >= quarter && data[i].price < currentPrice) {
      dropTo25 = ((currentPrice - data[i].price) / currentPrice) * 100;
      break;
    }
  }
  let level: Fragility["level"] = "calm";
  if (dropTo25 != null) {
    if (dropTo25 <= 12) level = "fragile";
    else if (dropTo25 <= 25) level = "elevated";
  }

  return { totalAtRisk, drainPct, nearestCliffPrice, nearestCliffDropPct, nearestCliffUsd, level };
}

function FragilityGauge({ fragility, currentSolPrice }: { fragility: Fragility; currentSolPrice: number }) {
  const { totalAtRisk, drainPct, nearestCliffPrice, nearestCliffDropPct, nearestCliffUsd, level } = fragility;
  const levelStyle = {
    calm: { dot: "bg-emerald-400", text: "text-emerald-400", label: "Calm" },
    elevated: { dot: "bg-amber-400", text: "text-amber-400", label: "Elevated" },
    fragile: { dot: "bg-red-400", text: "text-red-400", label: "Fragile" },
  }[level];

  return (
    <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Card className="flex items-center justify-between p-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-zinc-500">Market state</div>
          <div className={`mt-1 flex items-center gap-2 text-lg font-semibold ${levelStyle.text}`}>
            <span className={`h-2.5 w-2.5 rounded-full ${levelStyle.dot} ${level === "fragile" ? "animate-pulse" : ""}`} />
            {levelStyle.label}
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs text-zinc-500">SOL now</div>
          <div className="text-lg font-semibold tabular-nums text-zinc-200">${currentSolPrice.toFixed(2)}</div>
        </div>
      </Card>

      <Card className="p-4">
        <div className="text-xs uppercase tracking-wider text-zinc-500">Steepest cliff</div>
        {nearestCliffPrice != null ? (
          <>
            <div className="mt-1 text-lg font-semibold tabular-nums text-red-400">
              −{nearestCliffDropPct!.toFixed(1)}% → ${nearestCliffPrice.toFixed(2)}
            </div>
            <div className="mt-0.5 text-xs text-zinc-500">{fmtUsd(nearestCliffUsd!)} clears at this level</div>
          </>
        ) : (
          <div className="mt-1 text-lg font-semibold text-zinc-300">—</div>
        )}
      </Card>

      <Card className="p-4">
        <div className="text-xs uppercase tracking-wider text-zinc-500">Total at risk</div>
        <div className="mt-1 text-lg font-semibold tabular-nums text-zinc-200">{fmtUsd(totalAtRisk)}</div>
        <div className="mt-0.5 text-xs text-zinc-500">fully unwinds by −{drainPct.toFixed(0)}%</div>
      </Card>
    </div>
  );
}

interface ChartPoint {
  price: number;
  liquidatedUsd: number;
}

function buildChartData(positions: LiqPosition[], priceMin: number, priceMax: number, priceImpact: (sol: number, price: number) => number): ChartPoint[] {
  const STEPS = 80;
  const data: ChartPoint[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const price = priceMax - ((priceMax - priceMin) * i) / STEPS;
    const sim = quickCascadeSum(positions, price, priceImpact);
    data.push({ price, liquidatedUsd: sim });
  }
  return data.sort((a, b) => a.price - b.price);
}

function quickCascadeSum(positions: LiqPosition[], startPrice: number, priceImpact: (sol: number, price: number) => number): number {
  const seen = new Set<string>();
  let currentPrice = startPrice;
  let totalDebt = 0;
  for (let wave = 0; wave < 5; wave++) {
    let solSeized = 0;
    let waveDebt = 0;
    let any = false;
    for (const p of positions) {
      if (seen.has(p.obligationAddress)) continue;
      if (p.liquidationPrice >= currentPrice && p.liquidationPrice > 0) {
        seen.add(p.obligationAddress);
        solSeized += p.collateralSol;
        waveDebt += p.debtUsdc;
        any = true;
      }
    }
    if (!any) break;
    totalDebt += waveDebt;
    if (solSeized === 0) break;
    const next = priceImpact(solSeized, currentPrice);
    if (next >= currentPrice) break;
    currentPrice = next;
  }
  return totalDebt;
}

function findDangerCliffs(data: ChartPoint[]): Array<{ price: number; deltaUsd: number }> {
  const total = data.length ? data[0].liquidatedUsd : 0;
  // Adaptive: a "cliff" clears at least 6% of all at-risk debt in one step
  // (floored at $1M), so the markers stay meaningful regardless of scale.
  const threshold = Math.max(1_000_000, total * 0.06);
  const cliffs: Array<{ price: number; deltaUsd: number }> = [];
  for (let j = 0; j < data.length - 1; j++) {
    // Debt cleared as price drops from data[j+1] to data[j].
    const delta = data[j].liquidatedUsd - data[j + 1].liquidatedUsd;
    if (delta >= threshold) {
      cliffs.push({ price: data[j].price, deltaUsd: delta });
    }
  }
  // Keep the three largest clusters.
  return cliffs.sort((a, b) => b.deltaUsd - a.deltaUsd).slice(0, 3);
}
