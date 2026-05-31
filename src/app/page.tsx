import { fetchAllKaminoSolUsdcPositions, mockPositions } from "@/lib/kamino";
import { fetchCurrentSolPrice } from "@/lib/pyth";
import { precomputeQuoteCurve } from "@/lib/jupiter";
import { fetchDriftSolPerp } from "@/lib/drift";
import { Simulator } from "@/components/simulator";

export const revalidate = 300;
export const maxDuration = 60;

export default async function Home() {
  const currentSolPrice = await fetchCurrentSolPrice();

  const [fetched, curve, drift] = await Promise.all([
    fetchAllKaminoSolUsdcPositions(),
    precomputeQuoteCurve(),
    fetchDriftSolPerp(currentSolPrice),
  ]);

  const usingMock = fetched.length === 0;
  const kaminoPositions = usingMock ? mockPositions(currentSolPrice) : fetched;

  return (
    <Simulator
      kaminoPositions={kaminoPositions}
      driftPositions={drift.positions}
      driftStats={drift.stats}
      currentSolPrice={currentSolPrice}
      usingMock={usingMock}
      curve={curve}
    />
  );
}
