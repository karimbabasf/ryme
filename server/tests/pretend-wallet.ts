// A wallet as the phone has it: the key that owns the money, the points key, and what each of them signs.
import { ed25519 } from "npm:@noble/curves@2.5.0/ed25519.js"
import { base64, hex, utf8 } from "../supabase/functions/_shared/bytes.ts"
import { linkText, requestText } from "../supabase/functions/_shared/sign.ts"

export class PretendWallet {
  private readonly owner = ed25519.utils.randomSecretKey()
  private readonly points = ed25519.utils.randomSecretKey()
  readonly account = hex(ed25519.getPublicKey(this.owner))
  readonly key = hex(ed25519.getPublicKey(this.points))

  link(account = this.account, key = this.key): string { return base64(ed25519.sign(utf8(linkText(account, key)), this.owner)) }
  sign(path: string, body: Uint8Array): string { return base64(ed25519.sign(utf8(requestText(path, body)), this.points)) }
  signWithOwner(path: string, body: Uint8Array): string { return base64(ed25519.sign(utf8(requestText(path, body)), this.owner)) }
  signWithPointsKey(text: string): string { return base64(ed25519.sign(utf8(text), this.points)) }
}
