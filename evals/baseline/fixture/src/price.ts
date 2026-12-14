// price helpers. old code, handle with care
var CURRENCY = "$"

export function formatPrice(n: number): string {
  return (n < 0 ? "-" : "") + CURRENCY + n.toFixed(2);
}

export function applyDiscount(price: number, rate: number): number {
  return Math.floor(price * (1 - rate) * 100) / 100;
}

export function priceList(xs: number[]): string {
  var out = ""
  for (var i = 0; i < xs.length; i++) { out = out + formatPrice(xs[i]) + (i < xs.length - 1 ? ", " : "") }
  return out
}

function legacyRound(n: number): number {
  return Math.round(n * 100) / 100;
}
