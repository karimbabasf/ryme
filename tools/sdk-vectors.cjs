// Makes RymeTests/Fixtures/sdk-vectors.json with NEAR Intents' own packages, so the Swift code is tested against them
// and not against our memory of them. Nothing here talks to a network or touches a real key: every key comes from a
// fixed word below. Run it in an empty folder outside this repo:
//
//   npm init -y
//   npm install --ignore-scripts --save-exact @defuse-protocol/intents-sdk@0.99.0 @defuse-protocol/one-click-sdk-typescript@0.1.26
//   cp <repo>/tools/sdk-vectors.cjs . && node sdk-vectors.cjs <repo>/RymeTests/Fixtures
const { createHash, createHmac, createPrivateKey, createPublicKey, pbkdf2Sync, sign } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { quoteHash, verifyQuoteSignature } = require('@defuse-protocol/one-click-sdk-typescript');
const { computeIntentHash, IntentPayloadBuilder, VersionedNonceBuilder } = require('@defuse-protocol/intents-sdk');
const { actionCreators, createTransaction, encodeTransaction, Signature, SignedTransaction } = require('@near-js/transactions');
const { PublicKey } = require('@near-js/crypto');
const { base58 } = require('@scure/base');

const fixtures = process.argv[2];
const read = (name) => JSON.parse(readFileSync(`${fixtures}/${name}.json`, 'utf8'));
const version = (name) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version;

/** The same "random" bytes every run. */
const bytes = (word, count) => createHash('sha512').update(word).digest().subarray(0, count);
const number = (word, below) => BigInt('0x' + bytes(word, 16).toString('hex')) % below;

function ed25519(seed) {
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const publicKey = Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url');
  return { seed, publicKey, text: 'ed25519:' + base58.encode(publicKey), account: publicKey.toString('hex'), sign: (data) => sign(null, data, key) };
}

/** m/44'/397'/0' by SLIP-0010, with nothing but node's own hashes. */
function walletKey(words) {
  let node = createHmac('sha512', 'ed25519 seed').update(pbkdf2Sync(words, 'mnemonic', 2048, 64, 'sha512')).digest();
  for (const index of [44, 397, 0]) {
    const step = Buffer.alloc(37);
    node.copy(step, 1, 0, 32);
    step.writeUInt32BE(index + 0x80000000, 33);
    node = createHmac('sha512', node.subarray(32)).update(step).digest();
  }
  return ed25519(node.subarray(0, 32));
}

// Quotes: what 1Click signs, and which changes its own SDK notices.
const venue = ed25519(bytes('venue', 32));
const signed = (response) => ({ ...response, signature: 'ed25519:' + base58.encode(venue.sign(Buffer.from(quoteHash(response)))) });
const changed = (response, path, value) => {
  const copy = structuredClone(response);
  const last = path.at(-1), holder = path.slice(0, -1).reduce((at, key) => at[key], copy);
  if (value === undefined) delete holder[last]; else holder[last] = value;
  return copy;
};
const [live, dry, deposit] = ['quote-live', 'quote-dry', 'quote-deposit'].map(read);
const variants = {
  live, dry, deposit,
  'with a memo': changed(live, ['quote', 'depositMemo'], '1234'),
  'every optional field set': ['referral', 'virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg']
    .reduce((at, key) => changed(at, ['quoteRequest', key], `my ${key}`), changed(live, ['quoteRequest', 'quoteWaitingTimeMs'], 3000)),
  'every optional field empty': ['referral', 'virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg']
    .reduce((at, key) => changed(at, ['quoteRequest', key], ''), changed(live, ['quoteRequest', 'quoteWaitingTimeMs'], 0)),
  'optional fields in the quote as well': ['virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg']
    .reduce((at, key) => changed(at, ['quote', key], `the quote's ${key}`), changed(live, ['quoteRequest', 'customRecipientMsg'], 'mine')),
  'fees': changed(changed(live, ['quote', 'refundFee'], '1900'), ['quote', 'withdrawFee'], '300000'),
  'no end date on the quote': changed(live, ['quote', 'deadline'], undefined),
  'empty text and zero': changed(changed(live, ['quote', 'timeEstimate'], 0), ['quote', 'depositMemo'], ''),
  'letters JSON has to escape': changed(live, ['quoteRequest', 'recipient'], 'a"b\\c/d\n\t\u0001\u007f\u2028é😀'),
  'fields nobody signs': changed(changed(live, ['quote', 'extra'], { b: [1, null] }), ['quoteRequest', 'sessionId'], 'abc'),
  'an address pasted into a dry quote': changed(dry, ['quote', 'depositAddress'], 'e'.repeat(64)),
};
const good = Object.entries(variants).map(([name, response]) => [name, signed(response)]);
const fields = (part) => Object.keys(live[part]).map((key) => [part, key]);
const paths = [...fields('quoteRequest'), ...fields('quote'), ['quote', 'depositMemo'], ['quote', 'customRecipientMsg'], ['quoteRequest', 'referral'],
  ['quoteRequest', 'customRecipientMsg'], ['quoteRequest', 'virtualChainRecipient'], ['quoteRequest', 'quoteWaitingTimeMs'], ['timestamp'], ['correlationId']];
const tampered = paths.flatMap((path) => [[`${path.join('.')} changed`, changed(signed(live), path, '2')], [`${path.join('.')} removed`, changed(signed(live), path, undefined)]]);
const quotes = [...good, ...tampered].map(([name, response]) => ({ name, text: quoteHash(response), verifies: verifyQuoteSignature(response, venue.text), response }));

// Nonces and payloads: what intents.near reads.
const when = (index) => new Date(1797665415017 + index * 86_400_123);
const nonces = Array.from({ length: 24 }, (_, index) => {
  const salt = bytes(`salt ${index}`, 4), random = bytes(`nonce ${index}`, 15);
  return { salt: salt.toString('hex'), deadline: when(index).toISOString(), random: random.toString('hex'), nonce: VersionedNonceBuilder.encodeNonce(salt, when(index), random) };
});
const payloads = () => Promise.all(nonces.slice(0, 8).map(async ({ salt, nonce }, index) => {
  const transfer = {
    intent: 'transfer', receiver_id: bytes(`receiver ${index}`, 32).toString('hex'),
    tokens: { [['nep141:wrap.near', 'nep245:v2_1.omni.hot.tg:1117_'][index % 2]]: String(number(`units ${index}`, 2n ** 128n)) },
  };
  const payload = new IntentPayloadBuilder({ envConfig: { contractID: 'intents.near' }, saltManager: null })
    .setSigner(bytes(`signer ${index}`, 32).toString('hex')).setDeadline(when(index)).setNonce(nonce).addIntent(transfer).buildWithSalt(Buffer.from(salt, 'hex'));
  const text = JSON.stringify(payload);
  return { payload: text, hash: await computeIntentHash({ standard: 'raw_ed25519', payload: text, public_key: '', signature: '' }) };
}));

// The one NEAR transaction the app writes, by near-api-js.
const tera = 10n ** 12n, registration = 1_250_000_000_000_000_000_000n;
const transactions = Array.from({ length: 8 }, (_, index) => {
  const key = walletKey('shoot island position soft burden budget tooth cruel issue economy destroy above');
  const plain = index % 4 === 3 ? 0n : number(`plain ${index}`, 10n ** 30n), wrapped = index % 2 ? number(`wrapped ${index}`, 10n ** 30n) : 0n;
  const needsRegistration = index % 3 === 0, nonce = number(`near ${index}`, 2n ** 63n), blockHash = bytes(`block ${index}`, 32);
  const call = (method, args, gas, deposit) => actionCreators.functionCall(method, Buffer.from(JSON.stringify(args)), gas * tera, deposit);
  const actions = [
    ...(needsRegistration ? [call('storage_deposit', { registration_only: true }, 10n, registration)] : []),
    ...(plain > 0n ? [call('near_deposit', {}, 10n, plain)] : []),
    call('ft_transfer_call', { amount: String(plain + wrapped), msg: '', receiver_id: 'intents.near' }, 100n, 1n),
  ];
  const transaction = createTransaction(key.account, PublicKey.from(key.text), 'wrap.near', nonce, actions, blockHash);
  const hash = createHash('sha256').update(encodeTransaction(transaction)).digest();
  const bytesToSend = new SignedTransaction({ transaction, signature: new Signature({ keyType: 0, data: key.sign(hash) }) }).encode();
  return {
    plain: String(plain), wrapped: String(wrapped), needsRegistration, nonce: String(nonce), blockHash: blockHash.toString('hex'),
    signed: Buffer.from(bytesToSend).toString('base64'), hash: base58.encode(hash),
  };
});

const accounts = [...new Set(read('bip39-vectors').map(({ words }) => words))].map((words) => ({ words, account: walletKey(words).account }));

payloads().then((payloads) => {
  const madeBy = ['@defuse-protocol/one-click-sdk-typescript', '@defuse-protocol/intents-sdk', '@near-js/transactions'].map((name) => `${name} ${version(name)}`);
  const out = { madeBy, venue: venue.text, quotes, nonces, payloads, transactions, accounts };
  writeFileSync(`${fixtures}/sdk-vectors.json`, JSON.stringify(out, null, 1) + '\n');
  console.log(madeBy.join(', '), Object.entries(out).slice(2).map(([key, all]) => `${all.length} ${key}`).join(', '));
  console.log('changes the SDK does not notice:', quotes.slice(good.length).filter((one) => one.verifies).map((one) => one.name).join(', '));
});
