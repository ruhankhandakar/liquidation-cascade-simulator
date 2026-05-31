const PYTH_SOL_USD_FEED_ID = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const HERMES_BASE = "https://hermes.pyth.network/v2/updates/price/latest";

export async function fetchCurrentSolPrice(): Promise<number> {
  try {
    const res = await fetch(`${HERMES_BASE}?ids[]=${PYTH_SOL_USD_FEED_ID}`, {
      next: { revalidate: 300 },
    });
    if (!res.ok) throw new Error(`Hermes ${res.status}`);
    const json: HermesResponse = await res.json();
    const parsed = json.parsed?.[0];
    if (!parsed?.price) throw new Error("malformed Hermes response");
    const { price, expo } = parsed.price;
    return Number(price) * Math.pow(10, Number(expo));
  } catch (err) {
    console.warn("[pyth] fallback SOL price; Hermes fetch failed:", err);
    return 180;
  }
}

interface HermesResponse {
  parsed?: Array<{
    price?: { price: string; expo: number };
  }>;
}
