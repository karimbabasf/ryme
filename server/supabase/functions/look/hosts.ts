// The closed list of services the Telegram app may ask through `look`: which ones, and the exact questions each may be asked. A page that holds keys
// reaches as few places as it can, these services let no web page ask them, and this way none of them sees anybody's IP address. Nothing here reads
// Deno or the network, so the app's own tests hold its questions to this list (telegram/test/agent/hosts.test.ts).
//
// Every path has one form from its first letter to its last, with the room a hash, an address or a number needs and no more. So nobody can use this as a
// way to anywhere else, and a name that a stranger wrote into a token can't become another question.

export interface Service {
  readonly origin: string
  readonly asks: readonly { readonly method: "GET" | "POST"; readonly path: RegExp }[]
  /** Headers of the answer that the app has to see. Intel sends its certificates there and nowhere else. */
  readonly tells?: readonly string[]
  /** The only hosts a redirect may lead to. With every other service a redirect is not followed. */
  readonly leadsTo?: readonly string[]
}

/** The app's longest question is about 2 KB: eight coins of Sui by their types. */
export const mostBody = 4 * 1024
/** Thirty coins in one question about prices, each with a long name of its own. */
export const mostPath = 8 * 1024

const get = (...paths: string[]) => paths.map((path) => ({ method: "GET" as const, path: new RegExp(`^${path}$`) }))
const post = (...paths: string[]) => paths.map((path) => ({ method: "POST" as const, path: new RegExp(`^${path}$`) }))

const hash = "[0-9a-f]{64}", evm = "0x[0-9a-fA-F]{40}", few = "\\d{1,2}", time = "\\d{1,10}"
/** Letters and digits only: the old forms of Bitcoin and its kind, and the new ones. */
const cash = "[0-9A-Za-z]{25,90}", bch = `bitcoincash:${cash}`, tron = "T[0-9A-Za-z]{33}", ton = "[0-9A-Za-z_\\-]{48}", stellar = "G[A-Z2-7]{55}"
const near = "[0-9a-z][0-9a-z_.\\-]{1,63}"
/** Anything, written so that it stays one word of a link. */
const word = "(?:[0-9A-Za-z]|%[0-9A-F]{2})"

const node = post("/"), esplora = get(`/api/tx/${hash}`, `/api/address/${cash}`)
const blockscout = get(`/api/v2/addresses/${evm}/transactions`)

const list: Record<string, Omit<Service, "origin">> = {
  // EVM chains: their nodes, who keeps lists of transactions, and who knows names
  "eth.drpc.org": { asks: node },
  "base.drpc.org": { asks: node },
  "arbitrum.drpc.org": { asks: node },
  "optimism.drpc.org": { asks: node },
  "polygon.drpc.org": { asks: node },
  "avalanche.drpc.org": { asks: node },
  "bsc.drpc.org": { asks: node },
  "ethereum-rpc.publicnode.com": { asks: node },
  "base-rpc.publicnode.com": { asks: node },
  "polygon-bor-rpc.publicnode.com": { asks: node },
  "bsc-rpc.publicnode.com": { asks: node },
  "mainnet.base.org": { asks: node },
  "arb1.arbitrum.io": { asks: post("/rpc") },
  "mainnet.optimism.io": { asks: node },
  "bsc-dataseed.bnbchain.org": { asks: node },
  "api.avax.network": { asks: post("/ext/bc/C/rpc") },
  "data-api.avax.network": { asks: get(`/v1/chains/43114/addresses/${evm}/transactions\\?pageSize=${few}`) },
  "eth.blockscout.com": { asks: blockscout },
  "base.blockscout.com": { asks: blockscout },
  "arbitrum.blockscout.com": { asks: blockscout },
  "explorer.optimism.io": { asks: blockscout },
  "polygon.blockscout.com": { asks: blockscout },
  "api.4byte.sourcify.dev": { asks: get("/signature-database/v1/lookup\\?function=0x[0-9a-f]{8}&filter=true") },
  "api.gopluslabs.io": { asks: get(`/api/v1/address_security/${evm}\\?chain_id=\\d{1,6}`) },
  "metadata.services.blockscout.com": {
    asks: get(`/api/v1/metadata\\?addresses=${evm}(?:,${evm}){0,11}&chainId=\\d{1,6}&tagsLimit=5`),
  },

  // The other chains
  "api.mainnet-beta.solana.com": { asks: node },
  "solana-rpc.publicnode.com": { asks: node },
  "archival-rpc.mainnet.fastnear.com": { asks: node },
  "api.nearblocks.io": { asks: get(`/v1/account/${near}/txns\\?per_page=${few}&order=desc`) },
  "mempool.space": { asks: [...esplora, ...get(`/api/address/${cash}/txs`)] },
  "blockstream.info": { asks: esplora },
  "litecoinspace.org": { asks: [...esplora, ...get(`/api/address/${cash}/txs`)] },
  "api.blockcypher.com": {
    asks: get(
      `/v1/doge/main/txs/${hash}\\?limit=50&includeHex=false`,
      `/v1/doge/main/addrs/${cash}/balance`,
      `/v1/doge/main/addrs/${cash}\\?limit=${few}`,
    ),
  },
  "api.blockchair.com": { asks: get(`/dogecoin/dashboards/transaction/${hash}`) },
  "rest1.biggestfan.net": { asks: get(`/v2/transaction/details/${hash}`) },
  "api.blockchain.info": {
    asks: get(
      `/haskoin-store/bch/transaction/${hash}`,
      `/haskoin-store/bch/address/${bch}/balance`,
      `/haskoin-store/bch/address/${bch}/transactions\\?limit=${few}`,
    ),
  },
  "mainnet.zcashexplorer.app": { asks: get(`/api/v1/tx/${hash}`, `/api/v1/address/${cash}`) },
  "api.zecblock.com": { asks: get(`/v1/transactions/${hash}`, `/v1/addresses/${cash}`) },
  "api.trongrid.io": {
    asks: [
      ...post("/wallet/(?:gettransactionbyid|gettransactioninfobyid|triggerconstantcontract)"),
      ...get(
        `/v1/accounts/${tron}`,
        `/v1/accounts/${tron}/transactions\\?limit=${few}`,
        `/v1/accounts/${tron}/transactions/trc20\\?limit=${few}`,
      ),
    ],
  },
  "tron-rpc.publicnode.com": { asks: post("/wallet/(?:gettransactionbyid|gettransactioninfobyid)") },
  "xrplcluster.com": { asks: node },
  "s1.ripple.com": { asks: node },
  "tonapi.io": {
    asks: get(
      `/v2/events/${hash}`,
      `/v2/jettons/${ton}`,
      `/v2/accounts/${ton}`,
      `/v2/accounts/${ton}/jettons\\?currencies=usd`,
      `/v2/accounts/${ton}/events\\?limit=${few}`,
    ),
  },
  "api.koios.rest": {
    asks: post(
      "/api/v1/tx_info",
      "/api/v1/address_assets",
      "/api/v1/address_info\\?select=address,balance,script_address",
      `/api/v1/address_txs\\?order=block_height\\.desc&limit=${few}`,
    ),
  },
  "graphql.mainnet.sui.io": { asks: post("/graphql") },
  "api.mainnet.aptoslabs.com": {
    asks: [...post("/v1/graphql"), ...get(`/v1/transactions/by_hash/0x${hash}`, "/v1/transactions/by_version/\\d{1,20}")],
  },
  "horizon.stellar.org": {
    asks: get(
      `/transactions/${hash}`,
      `/transactions/${hash}/effects\\?limit=100`,
      `/accounts/${stellar}`,
      `/accounts/${stellar}/transactions\\?order=desc&limit=${few}`,
    ),
  },
  "rpc.hyperliquid.xyz": { asks: post("/explorer") },

  // Prices and candles
  "coins.llama.fi": { asks: get(`/prices/(?:current|historical/${time})/(?:[0-9A-Za-z:._,\\-]|%[0-9A-F]{2}){3,7900}\\?searchWidth=4h`) },
  "api.exchange.coinbase.com": {
    asks: get(`/products/[0-9A-Z]{2,12}-USD/candles\\?granularity=(?:900|3600|86400)&start=${time}&end=${time}`),
  },
  "api.dexscreener.com": {
    asks: get(
      "/tokens/v1/solana/[0-9A-Za-z]{32,44}(?:,[0-9A-Za-z]{32,44}){0,7}",
      `/latest/dex/tokens/${word}{26,240}`,
      `/latest/dex/search\\?q=${word}{1,960}`,
    ),
  },
  "api.geckoterminal.com": {
    asks: get(
      "/api/v2/networks/[a-z_\\-]{2,20}/pools/[0-9A-Za-z_\\-:]{20,90}/ohlcv/(?:minute|hour|day)" +
        `\\?aggregate=(?:1|4|15)&limit=\\d{1,4}&before_timestamp=${time}&currency=usd`,
    ),
  },

  // News
  "www.theblock.co": { asks: get("/rss\\.xml") },
  "decrypt.co": { asks: get("/feed") },
  "blockworks.com": { asks: get("/feed") },
  "cointelegraph.com": { asks: get("/rss") },
  "thedefiant.io": { asks: get("/api/feed") },
  "crypto.news": { asks: get("/feed/") },
  "news.google.com": { asks: get(`/rss/search\\?q=${word}{1,960}&hl=en-US&gl=US&ceid=US:en`) },

  // What the proof of the model's machine is held against. The app checks every signature on it by itself.
  "api.trustedservices.intel.com": {
    asks: get(
      "/tdx/certification/v4/tcb\\?fmspc=[0-9a-f]{12}",
      "/tdx/certification/v4/qe/identity",
      "/sgx/certification/v4/pckcrl\\?ca=platform&encoding=der",
    ),
    tells: ["tcb-info-issuer-chain", "sgx-enclave-identity-issuer-chain", "sgx-pck-crl-issuer-chain"],
  },
  "certificates.trustedservices.intel.com": { asks: get("/IntelSGXRootCA\\.der") },
  "github.com": {
    asks: get("/nearai/golden-measurements/releases/latest/download/golden-measurements\\.json(?:\\.sigstore\\.json)?"),
    leadsTo: ["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"],
  },
}

/** What the app reads from a chain's node, and nothing that writes or sends. A node takes one of these, or a list of up to ten. */
export const reads = new Set([
  "eth_call", "eth_chainId", "eth_getBalance", "eth_getBlockByNumber", "eth_getCode", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt", "debug_traceTransaction",
  "getAccountInfo", "getSignaturesForAddress", "getTokenAccountsByOwner", "getTransaction", "getMultipleAccounts", "getBalance", "query", "tx", "EXPERIMENTAL_tx_status", "block", "chunk",
  "account_info", "account_lines", "account_tx",
])
/** The services that are nodes, and are asked in JSON-RPC. */
const nodes = new Set(Object.entries(list).filter(([, service]) => service.asks.some((ask) => ask.method === "POST" && ["/", "/rpc", "/ext/bc/C/rpc"].some((path) => ask.path.test(path)))).map(([name]) => name))

/** The services that are asked in GraphQL, where one address takes reads and writes alike. */
const graphs = new Set(["graphql.mainnet.sui.io", "api.mainnet.aptoslabs.com"])

/** True for every body that is neither for a node nor in GraphQL, and for those only when each of its questions is a read. */
export function readsOnly(to: string, body: string | null): boolean {
  if (body === null || (!nodes.has(to) && !graphs.has(to))) return true
  let said: unknown
  try {
    said = JSON.parse(body)
  } catch {
    return false
  }
  // The app's own form, letter by letter. A name that stands twice would be read here as the last one, and by the service perhaps as the first.
  if (JSON.stringify(said) !== body) return false
  const isOne = (ask: unknown): ask is Record<string, unknown> => typeof ask === "object" && ask !== null && !Array.isArray(ask)
  // The words that begin a write have no other spelling in GraphQL, so they may stand nowhere in the text. What a person asks about is in the variables.
  if (graphs.has(to)) return isOne(said) && Object.keys(said).every((name) => name === "query" || name === "variables") && typeof said.query === "string" && !/mutation|subscription/i.test(said.query)
  const asks = Array.isArray(said) ? said : [said]
  return asks.length >= 1 && asks.length <= 10 && asks.every((ask) => isOne(ask) && reads.has(ask.method as string))
}

/** Each service under the name the app gives it, which is its host. */
export const services: Readonly<Record<string, Service>> = Object.fromEntries(
  Object.entries(list).map(([name, service]) => [name, { origin: `https://${name}`, ...service }]),
)

/** Whether the app may ask this. The question then goes to `services[to].origin + path`. `size` is the body's in bytes, and 0 without one. */
export function allowed(to: string, method: string, path: string, size: number): boolean {
  if (!Object.hasOwn(services, to) || path.length > mostPath) return false
  if (method === "POST" ? size < 1 || size > mostBody : size !== 0) return false
  return services[to]!.asks.some((ask) => ask.method === method && ask.path.test(path))
}
