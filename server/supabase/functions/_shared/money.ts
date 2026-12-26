/**
 * What an amount is worth, in dollars with six decimals, cut and never rounded up. All in whole numbers: a price is read by its own digits.
 * Only for what a wallet holds. What a move was worth is 1Click's word.
 */
export function dollars(units: string, decimals: number, price: number): string {
  const [whole, power] = digits(price), micro = BigInt(units) * whole * 1_000_000n, down = decimals - power
  const value = down >= 0 ? micro / 10n ** BigInt(down) : micro * 10n ** BigInt(-down)
  return spell(value)
}

export const spell = (micro: bigint): string => `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, "0")}`

export function micro(text: string): bigint {
  const [whole, rest = ""] = text.split(".")
  return BigInt(whole) * 1_000_000n + BigInt(rest.padEnd(6, "0").slice(0, 6))
}

/** 0.9997 is 9997 and -4, also when it is spelled 1e-7. */
function digits(price: number): [bigint, number] {
  const found = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(price))
  if (!found) return [0n, 0]
  const rest = found[2] ?? ""
  return [BigInt(found[1] + rest), Number(found[3] ?? 0) - rest.length]
}
