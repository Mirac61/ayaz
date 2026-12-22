// The marketplace tab's path, and the wish to show it filtered: a tab already open has to re-filter, a new one reads it on mount.
export const MARKET = "market://";

export type MarketKind = "all" | "themes" | "icons" | "languages" | "plugins";
export interface MarketWish {
  kind: MarketKind;
  query: string;
}

let wanted: MarketWish | null = null;
const listeners = new Set<(w: MarketWish) => void>();

export function wishMarket(w: MarketWish) {
  if (!listeners.size) {
    wanted = w;
    return;
  }
  listeners.forEach((l) => l(w));
}

export function takeMarketWish(): MarketWish | null {
  const w = wanted;
  wanted = null;
  return w;
}

export function onMarketWish(fn: (w: MarketWish) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

// Go sends this to one editor window for the Settings window's "Get more" (app/marketplace.go).
export const MARKET_EVENT = "ayaz:marketplace";
