import { expect, test } from "vitest";
import { allowed, mostBody, mostPath, readsOnly, services } from "../../../server/supabase/functions/look/hosts";

const hash = "ab".repeat(32), evm = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

const questions: [string, "GET" | "POST", string][] = [
  ["eth.drpc.org", "POST", "/"],
  ["arb1.arbitrum.io", "POST", "/rpc"],
  ["api.avax.network", "POST", "/ext/bc/C/rpc"],
  ["data-api.avax.network", "GET", `/v1/chains/43114/addresses/${evm}/transactions?pageSize=3`],
  ["eth.blockscout.com", "GET", `/api/v2/addresses/${evm}/transactions`],
  ["api.4byte.sourcify.dev", "GET", "/signature-database/v1/lookup?function=0xa9059cbb&filter=true"],
  ["api.gopluslabs.io", "GET", `/api/v1/address_security/${evm}?chain_id=8453`],
  ["metadata.services.blockscout.com", "GET", `/api/v1/metadata?addresses=${evm},${evm}&chainId=1&tagsLimit=5`],
  ["api.nearblocks.io", "GET", "/v1/account/some-body.tg/txns?per_page=9&order=desc"],
  ["mempool.space", "GET", `/api/tx/${hash}`],
  ["mempool.space", "GET", "/api/address/bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq/txs"],
  ["blockstream.info", "GET", "/api/address/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"],
  ["litecoinspace.org", "GET", `/api/tx/${hash}`],
  ["api.blockcypher.com", "GET", `/v1/doge/main/txs/${hash}?limit=50&includeHex=false`],
  ["api.blockcypher.com", "GET", "/v1/doge/main/addrs/DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L?limit=6"],
  ["api.blockchair.com", "GET", `/dogecoin/dashboards/transaction/${hash}`],
  ["rest1.biggestfan.net", "GET", `/v2/transaction/details/${hash}`],
  ["api.blockchain.info", "GET", "/haskoin-store/bch/address/bitcoincash:qp3wjpa3tjlj042z2wv7hahsldgwhwy0rq9sywjpyy/balance"],
  ["mainnet.zcashexplorer.app", "GET", `/api/v1/tx/${hash}`],
  ["api.zecblock.com", "GET", "/v1/addresses/t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU"],
  ["api.trongrid.io", "POST", "/wallet/triggerconstantcontract"],
  ["api.trongrid.io", "GET", "/v1/accounts/TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t/transactions/trc20?limit=3"],
  ["xrplcluster.com", "POST", "/"],
  ["tonapi.io", "GET", `/v2/events/${hash}`],
  ["tonapi.io", "GET", "/v2/accounts/EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs/jettons?currencies=usd"],
  ["api.koios.rest", "POST", "/api/v1/address_info?select=address,balance,script_address"],
  ["api.koios.rest", "POST", "/api/v1/address_txs?order=block_height.desc&limit=3"],
  ["graphql.mainnet.sui.io", "POST", "/graphql"],
  ["api.mainnet.aptoslabs.com", "GET", `/v1/transactions/by_hash/0x${hash}`],
  ["horizon.stellar.org", "GET", `/transactions/${hash}/effects?limit=100`],
  ["rpc.hyperliquid.xyz", "POST", "/explorer"],
  ["coins.llama.fi", "GET", `/prices/current/coingecko:bitcoin-cash,base:${evm},sui:0x2::sui::SUI%3C?searchWidth=4h`],
  ["coins.llama.fi", "GET", "/prices/historical/1766200000/coingecko:ethereum?searchWidth=4h"],
  ["api.exchange.coinbase.com", "GET", "/products/BTC-USD/candles?granularity=3600&start=1766200000&end=1766300000"],
  ["api.dexscreener.com", "GET", "/latest/dex/search?q=%E9%BB%84%E9%87%91"],
  ["api.geckoterminal.com", "GET", `/api/v2/networks/polygon_pos/pools/${evm}/ohlcv/minute?aggregate=15&limit=200&before_timestamp=1766200000&currency=usd`],
  ["news.google.com", "GET", "/rss/search?q=%22NEAR%20Protocol%22%20crypto%20when%3A7d&hl=en-US&gl=US&ceid=US:en"],
  ["api.trustedservices.intel.com", "GET", "/tdx/certification/v4/tcb?fmspc=b0c06f000000"],
  ["github.com", "GET", "/nearai/golden-measurements/releases/latest/download/golden-measurements.json.sigstore.json"],
];

test.each(questions)("%s is asked by %s %s", (to, method, path) => {
  expect(allowed(to, method, path, method === "POST" ? 200 : 0)).toBe(true);
  // What is checked here is what goes out: the address is not read as another one on its way.
  expect(new URL(services[to]!.origin + path).href).toBe(`https://${to}${path}`);
  expect(allowed(to, method === "GET" ? "POST" : "GET", path, method === "GET" ? 200 : 0)).toBe(false);
});

test("no other service, also not by the names every object has", () => {
  for (const to of ["", "example.com", "evil.com/eth.drpc.org", "eth.drpc.org.", "ETH.DRPC.ORG", "constructor", "__proto__", "toString"]) expect(allowed(to, "POST", "/", 10), to).toBe(false);
});

test("a path has one form from its first letter to its last", () => {
  const bad: [string, string, string][] = [
    ["eth.drpc.org", "POST", ""], ["eth.drpc.org", "POST", "//evil.com/"], ["eth.drpc.org", "POST", "/?key=1"], ["eth.drpc.org", "POST", "@evil.com/"],
    ["mempool.space", "GET", `/api/tx/${hash}/hex`], ["mempool.space", "GET", `/api/tx/${hash}\n`], ["mempool.space", "GET", `/api/tx/${hash}#x`], ["mempool.space", "GET", `/api/tx/../tx/${hash}`],
    ["mempool.space", "GET", "/api/address/%2e%2e/txs"], ["api.nearblocks.io", "GET", "/v1/account/../txns?per_page=9&order=desc"], ["api.nearblocks.io", "GET", "/v1/account/a/b/txns?per_page=9&order=desc"],
    ["api.trongrid.io", "POST", "/wallet/broadcasttransaction"], ["api.trongrid.io", "POST", "/wallet/createtransaction"], ["horizon.stellar.org", "POST", "/transactions"],
    ["coins.llama.fi", "GET", "/prices/current/../../x?searchWidth=4h"], ["api.dexscreener.com", "GET", "/latest/dex/tokens/.."], ["api.dexscreener.com", "GET", "/latest/dex/search?q=a&b=c"],
    ["news.google.com", "GET", "/rss/search?q=a b&hl=en-US&gl=US&ceid=US:en"], ["github.com", "GET", "/nearai/golden-measurements/releases/latest/download/other.json"],
    ["api.trustedservices.intel.com", "GET", "/sgx/certification/v4/pckcrl?ca=processor&encoding=der"], ["eth.blockscout.com", "GET", `/api/v2/addresses/${hash}/transactions`],
  ];
  for (const [to, method, path] of bad) expect(allowed(to, method, path, method === "POST" ? 10 : 0), `${to} ${path}`).toBe(false);
});

test("sizes end, and only a POST has a body", () => {
  expect(allowed("eth.drpc.org", "POST", "/", mostBody)).toBe(true);
  expect(allowed("eth.drpc.org", "POST", "/", mostBody + 1)).toBe(false);
  expect(allowed("eth.drpc.org", "POST", "/", 0)).toBe(false);
  expect(allowed("decrypt.co", "GET", "/feed", 0)).toBe(true);
  expect(allowed("decrypt.co", "GET", "/feed", 1)).toBe(false);
  expect(allowed("decrypt.co", "PUT", "/feed", 0)).toBe(false);
  const long = (count: number) => `/prices/current/${"a".repeat(count)}?searchWidth=4h`;
  expect(allowed("coins.llama.fi", "GET", long(7000), 0)).toBe(true);
  expect(allowed("coins.llama.fi", "GET", long(mostPath), 0)).toBe(false);
});

test("every service is asked over https, at its own name", () => {
  for (const [name, service] of Object.entries(services)) {
    expect(service.origin).toBe(`https://${name}`);
    expect(service.asks.length).toBeGreaterThan(0);
    for (const ask of service.asks) expect(ask.path.source.startsWith("^") && ask.path.source.endsWith("$")).toBe(true);
  }
});

test("long nonsense is refused as fast as anything else", () => {
  const begun = performance.now();
  for (const to of Object.keys(services)) {
    for (const path of ["/".repeat(8000), `/prices/current/${"%41".repeat(2600)}!`, `/latest/dex/search?q=${"%4".repeat(3000)}`, `/api/v1/metadata?addresses=${`${evm},`.repeat(150)}x`]) allowed(to, "GET", path, 0);
  }
  expect(performance.now() - begun).toBeLessThan(500);
});

test("a service that speaks GraphQL is only ever read", () => {
  for (const to of ["graphql.mainnet.sui.io", "api.mainnet.aptoslabs.com"]) {
    const reads = (body: unknown) => readsOnly(to, typeof body === "string" ? body : JSON.stringify(body));
    expect(reads({ query: "query ($a: SuiAddress!) { address(address: $a) { balance { totalBalance } } }", variables: { a: "0x2" } })).toBe(true);
    expect(reads({ query: "{ chainIdentifier }" })).toBe(true);
    for (const query of ["mutation { executeTransaction(transactionDataBcs: \"\", signatures: []) { errors } }", "query A { chainIdentifier } mutation B { executeTransaction }", "#\nmutation{a}", "subscription { events }", 7, null]) expect(reads({ query }), String(query)).toBe(false);
    // A question that is only named, a list of them, and one that says its question twice.
    for (const body of [{}, { extensions: { persistedQuery: { sha256Hash: hash } } }, { query: "{ a }", extensions: {} }, [{ query: "{ a }" }], "not json", '{"query":"mutation { a }","query":"{ a }"}']) expect(reads(body), JSON.stringify(body)).toBe(false);
  }
});

test("a node is asked in one form, so nobody can read the question another way", () => {
  expect(readsOnly("eth.drpc.org", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [] }))).toBe(true);
  expect(readsOnly("eth.drpc.org", '{"method":"eth_sendRawTransaction","method":"eth_call"}')).toBe(false);
});
