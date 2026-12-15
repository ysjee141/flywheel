export interface Item {
  name: string;
  qty: number;
  price: number;
}

export function cartTotal(items: Item[]): number {
  return items.reduce((t, i) => t + (i.qty || 1) * i.price, 0);
}
