// Token launch radar: model, calibration and farm-plan generation.
//
// The snapshot records 758 protocols. This module decides which of them
// could plausibly launch a token of their own, and what that launch
// would be worth, using only figures inside the snapshot itself:
//
//   1. Eligibility mirrors the watchlist's own definition, applied to
//      the whole snapshot instead of just the $50M floor: a protocol
//      qualifies when it records no token (no CoinGecko id, no symbol)
//      and is not a wrapped, staked, bridged or exchange product of
//      something else, and is not a superseded version of itself.
//   2. The value multiple is calibrated, not invented: protocols in the
//      snapshot that DO trade a token reveal what the market pays per
//      dollar of TVL in each category (median market cap / TVL). A
//      category with few traded peers is shrunk toward the global
//      median, so thin evidence moves the number less.
//   3. The calibrated multiple is then tilted by three protocol-level
//      factors, all read off the same snapshot row: 7-day TVL momentum,
//      how long the protocol has run with no token (maturity), and how
//      many chains it is deployed on (distribution breadth).
//
// implied_value = TVL x category multiple x momentum x maturity x breadth
//
// Everything is deterministic: no clocks, no randomness, total-order
// sorts, so two runs of the program write identical bytes.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface RadarRow extends BoardRow {
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  multiple: number;
  momentum: number;
  maturity: number;
  breadth: number;
  watchlist: boolean;
}

export interface Radar {
  as_of: string;
  floor_usd: number;
  global_multiple: number;
  category_multiples: Record<string, { peers: number; multiple: number }>;
  rows: RadarRow[];
  early_size: number;
  live_size: number;
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

// ---------------------------------------------------------------------
// Eligibility: the watchlist's definition, generalised below the floor.
// ---------------------------------------------------------------------

const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const VERSION_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

export function isLaunchCandidate(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSION_NAME.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

// ---------------------------------------------------------------------
// Calibration: what the market pays per $1 of TVL, per category.
// ---------------------------------------------------------------------

function median(values: number[]): number {
  if (values.length === 0) return 0; // no peers: calibrate() clamps to the floor
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const SHRINK_PEERS = 5; // pseudo-count of global-median evidence per category
const MULTIPLE_MIN = 0.04;
const MULTIPLE_MAX = 2.0;

export function calibrate(snapshot: Snapshot): {
  global: number;
  perCategory: Map<string, { peers: number; multiple: number }>;
} {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    const key = p.category ?? '(uncategorised)';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const global = median(all);
  const perCategory = new Map<string, { peers: number; multiple: number }>();
  for (const [key, ratios] of ratiosByCategory) {
    const shrunk =
      (ratios.length * median(ratios) + SHRINK_PEERS * global) / (ratios.length + SHRINK_PEERS);
    perCategory.set(key, {
      peers: ratios.length,
      multiple: Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, shrunk)),
    });
  }
  return { global, perCategory };
}

// ---------------------------------------------------------------------
// Protocol-level factors.
// ---------------------------------------------------------------------

export function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  const clamped = Math.max(-80, Math.min(250, change7d));
  return 1 + 0.3 * Math.tanh(clamped / 60);
}

export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

export function maturityFactor(age: number | null): number {
  if (age === null) return 0.92;
  return 0.78 + 0.4 * (1 - Math.exp(-age / 500));
}

export function breadthFactor(chainCount: number): number {
  return 1 + 0.04 * Math.min(Math.max(chainCount - 1, 0), 4);
}

// ---------------------------------------------------------------------
// Farm plans: concrete, costed, generated from the protocol's own row.
// ---------------------------------------------------------------------

const CHAIN_COST: Record<string, { label: string; action: string }> = {
  Ethereum: { label: 'Ethereum mainnet', action: '$8-25 per transaction in gas' },
  Solana: { label: 'Solana', action: 'under $0.25 per transaction in fees' },
  BSC: { label: 'BNB Chain', action: '$0.20-0.60 per transaction in gas' },
  Arbitrum: { label: 'Arbitrum', action: '$0.30-1.50 per transaction in gas' },
  Base: { label: 'Base', action: '$0.10-0.80 per transaction in gas' },
  Optimism: { label: 'Optimism', action: '$0.30-1.20 per transaction in gas' },
  Polygon: { label: 'Polygon', action: 'under $0.10 per transaction in gas' },
  Avalanche: { label: 'Avalanche', action: '$0.30-0.90 per transaction in gas' },
  zkSync: { label: 'zkSync Era', action: '$0.20-1.00 per transaction in gas' },
  Linea: { label: 'Linea', action: '$0.30-1.20 per transaction in gas' },
  Scroll: { label: 'Scroll', action: '$0.30-1.20 per transaction in gas' },
  Mantle: { label: 'Mantle', action: '$0.10-0.60 per transaction in gas' },
  Sui: { label: 'Sui', action: 'under $0.10 per transaction in fees' },
  Aptos: { label: 'Aptos', action: 'under $0.10 per transaction in fees' },
};

function chainCost(chain: string): { label: string; action: string } {
  return CHAIN_COST[chain] ?? { label: chain, action: '$0.50-2.00 per transaction in gas' };
}

const CORE_ACTION: Record<string, string> = {
  Dexs: 'swap between the highest-volume pairs and add two-sided liquidity to one top pool',
  Lending: 'supply a blue-chip asset as collateral, borrow 25-35% against it, and repay on a weekly cycle',
  Yield: 'deposit into the highest-TVL vault and keep the position open across weekly snapshots',
  'Yield Aggregator': 'deposit into the flagship auto-compounding vault and rotate once a month at most',
  Derivatives: 'open small hedged perpetual positions (long one venue, short another) and roll them weekly',
  CDP: 'mint the stablecoin against over-collateralised collateral at 200%+ collateral ratio',
  Bridge: 'bridge the same assets across at least three routes in both directions',
  'Cross Chain Bridge': 'bridge the same assets across at least three routes in both directions',
  RWA: 'subscribe to the lowest-minimum tokenised asset and hold it to term',
  'Risk Curators': 'deposit into two curated vaults with different risk profiles and rebalance monthly',
  'Onchain Capital Allocator': 'allocate into two live strategies and keep both funded across the season',
  'Leveraged Farming': 'open one leveraged farming position at 2x or less and monitor its liquidation level daily',
  Indexes: 'buy and hold the broadest index basket, rebalancing only when its composition changes',
  Privacy: 'route a recurring private transfer through the protocol once a week',
  'Basis Trading': 'open the cash-and-carry basis position (spot long, perp short) and hold it for the funding cycle',
  Gaming: 'play the core game loop daily and hold earned in-game assets in the account',
};

function coreAction(category: string | null): string {
  if (category !== null && CORE_ACTION[category] !== undefined) return CORE_ACTION[category]!;
  return 'use the protocol\u2019s core product with real funds, the way a normal user would, every week';
}

function capitalTier(tvl: number): string {
  if (tvl >= 500_000_000) return '$2,500-$10,000';
  if (tvl >= 100_000_000) return '$1,000-$2,500';
  if (tvl >= 25_000_000) return '$250-$1,000';
  return '$50-$250';
}

const CATEGORY_RISK: Record<string, string> = {
  Dexs: 'watch impermanent loss: exit a pool if its price range drifts more than 20% from entry',
  Lending: 'keep the health factor above 1.6 and set a liquidation alert before borrowing more',
  CDP: 'keep the collateral ratio above 200% and top up within a day if it falls under 180%',
  Derivatives: 'cap leverage at 3x and keep margin for a 15% adverse move on every open position',
  'Leveraged Farming': 'check the liquidation level daily; a 2x position dies on a 45% adverse move',
  Bridge: 'split transfers across days and never bridge more than you can afford to have delayed',
  'Cross Chain Bridge': 'split transfers across days and never bridge more than you can afford to have delayed',
};

function riskLine(category: string | null): string {
  if (category !== null && CATEGORY_RISK[category] !== undefined) return CATEGORY_RISK[category]!;
  return 'keep position sizes small enough that a contract failure costs the gas budget, not the bankroll';
}

export function farmSteps(p: Protocol, age: number | null): string[] {
  const primary = p.chains[0] ?? 'Ethereum';
  const cost = chainCost(primary);
  const moreChains =
    p.chains.length > 1 ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}, where fees are usually lower.` : '';
  const sessions = p.change_7d !== null && p.change_7d > 20 ? '3-4 sessions a week' : '1-2 sessions a week';
  const weeks = age !== null && age > 540 ? '4-6 weeks' : '8-12 weeks';
  const growthNote =
    p.change_7d === null
      ? 'Its 7-day TVL change is unreported, so size it as a steady-state position.'
      : `Its TVL moved ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% in the last 7 days, which sets the pace below.`;
  return [
    `Set up on ${cost.label}: fund one wallet with the ${capitalTier(p.tvl_usd)} working stake plus a gas float; activity there costs ${cost.action}.${moreChains}`,
    `Core routine: ${coreAction(p.category)} on ${p.name}, in ${sessions}, so the wallet builds a real usage history instead of one large deposit.`,
    `Size to the protocol: ${p.name} holds $${Math.round(p.tvl_usd).toLocaleString('en-US')} in TVL, so the ${capitalTier(p.tvl_usd)} tier is large enough to matter and small enough to exit in one transaction. ${growthNote}`,
    `Run the routine for ${weeks}: keep every position open across weekly boundaries, save each transaction hash, and screenshot balances monthly as an eligibility record.`,
    `Risk discipline: ${riskLine(p.category)}. Stop adding funds if TVL falls 30% from entry or the team announces a token with a snapshot already taken.`,
  ];
}

// ---------------------------------------------------------------------
// Board construction.
// ---------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const { global, perCategory } = calibrate(snapshot);
  const watch = new Set(snapshot.watchlist);
  const rows: RadarRow[] = [];
  let live = 0;
  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) {
      live += 1;
      continue;
    }
    if (!isLaunchCandidate(p)) continue;
    const cal = perCategory.get(p.category ?? '(uncategorised)');
    const multiple = cal?.multiple ?? global;
    const momentum = momentumFactor(p.change_7d);
    const age = ageDays(p.listed_at, snapshot.as_of);
    const maturity = maturityFactor(age);
    const breadth = breadthFactor(p.chains.length);
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * maturity * breadth));
    rows.push({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: farmSteps(p, age),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      multiple,
      momentum,
      maturity,
      breadth,
      watchlist: watch.has(p.slug),
    });
  }
  rows.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  const board: BoardRow[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));
  const categoryMultiples: Radar['category_multiples'] = {};
  for (const key of [...perCategory.keys()].sort()) {
    categoryMultiples[key] = perCategory.get(key)!;
  }
  return {
    board,
    radar: {
      as_of: snapshot.as_of,
      floor_usd: snapshot.floor_usd,
      global_multiple: global,
      category_multiples: categoryMultiples,
      rows,
      early_size: rows.length,
      live_size: live,
    },
  };
}

/** The gate's shape, checked the same way the scorer checks it. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `row ${i + 1}: invented slug ${row.slug}`;
    if (seen.has(row.slug)) return `row ${i + 1}: duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank is ${row.rank}`;
    if (!(row.implied_value_usd > 0) || row.implied_value_usd > 100_000_000_000_000) {
      return `row ${i + 1}: implied value out of range`;
    }
    if (row.implied_value_usd > previous) return `row ${i + 1}: implied value rises with rank`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${i + 1}: farm step count`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${i + 1}: farm step of ${len} chars`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug missing from the board: ${slug}`;
  }
  return null;
}

/** The dashboard's data file, written beside the page. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
