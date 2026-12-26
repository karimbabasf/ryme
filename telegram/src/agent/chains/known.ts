import type { Chain } from "./chain";

/** Also the coin's id in the wallet. */
export interface KnownToken {
  readonly symbol: string;
  readonly decimals: number;
}
const of = (symbol: string, decimals = 18): KnownToken => ({ symbol, decimals }), usdc = of("USDC", 6), usdt = of("USDT", 6);

/** The app's own coins by their contracts, so one is known by what it is and never by what it calls itself. Taken from 1Click's list, as on iPhone, where a live test holds it to that. */
export const knownTokens: Partial<Record<Chain, ReadonlyMap<string, KnownToken>>> = {
  eth: new Map([
    ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", usdc], ["0xdac17f958d2ee523a2206206994597c13d831ec7", usdt], ["0x514910771af9ca656af840dff83e8264ecf986ca", of("LINK")],
    ["0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9", of("AAVE")], ["0x1f9840a85d5af5bf1d1762f925bdaddc4201f984", of("UNI")], ["0x6982508145454ce325ddbe47a25d4ec3d2311933", of("PEPE")],
    ["0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce", of("SHIB")],
  ]),
  base: new Map([["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", usdc]]),
  arb: new Map([["0xaf88d065e77c8cc2239327c5edb3a432268e5831", usdc], ["0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", usdt], ["0x912ce59144191c1204e64559fe8253a0e49e6548", of("ARB")]]),
  op: new Map([["0x0b2c639c533813f4aa9d7837caf62653d097ff85", usdc], ["0x94b008aa00579c1307b0ef2c499ad98a8ce58e58", usdt]]),
  pol: new Map([["0x3c499c542cef5e3811e1192ce70d8cc03d5c3359", usdc], ["0xc2132d05d31c914a87c6611c10748aeb04b58e8f", usdt]]),
  avax: new Map([["0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e", usdc], ["0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7", usdt]]),
  bsc: new Map([["0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", of("USDC")], ["0x55d398326f99059ff775485246999027b3197955", of("USDT")]]),
  sol: new Map([["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", usdc], ["Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", usdt]]),
  near: new Map([["17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1", usdc], ["usdt.tether-token.near", usdt], ["nbtc.bridge.near", of("BTC", 8)], ["wrap.near", of("NEAR", 24)]]),
  tron: new Map([["TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", usdt]]),
  sui: new Map([["0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC", usdc]]),
  aptos: new Map([["0xbae207659db88bea0cbead6da0ed00aac12edcdda169e591cd41c94180b46f3b", usdc], ["0x357b0b74bc833e95a115ad22604854d6b0fca151cecd94111770e5d6ffc9dc2b", usdt]]),
  ton: new Map([["EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs", usdt]]),
};
