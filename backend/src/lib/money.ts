/** Everything is integer paise, so no floating-point drift in the books. */
export const commissionOf = (subtotal: number, bps: number): number => Math.round((subtotal * bps) / 10_000);

/** Split `amount` across `weights` so the parts always add up exactly to `amount`. */
export function allocate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  let left = amount;
  return weights.map((w, i) => {
    const part = i === weights.length - 1 ? left : Math.floor((amount * w) / total);
    left -= part;
    return part;
  });
}
