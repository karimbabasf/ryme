// Minimal App Store Connect API client: swift ship/asc.swift <METHOD> <path> [json body]
// Reads ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH from the environment: set -a; source ship/.env
import CryptoKit
import Foundation

let env = ProcessInfo.processInfo.environment
let keyID = env["ASC_KEY_ID"]!, issuer = env["ASC_ISSUER_ID"]!
let pem = try! String(contentsOfFile: env["ASC_KEY_PATH"]!, encoding: .utf8)
let key = try! P256.Signing.PrivateKey(pemRepresentation: pem)
func b64(_ d: Data) -> String { d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
let now = Int(Date().timeIntervalSince1970)
let header = b64(try! JSONSerialization.data(withJSONObject: ["alg": "ES256", "kid": keyID, "typ": "JWT"]))
let claims = b64(try! JSONSerialization.data(withJSONObject: ["iss": issuer, "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"]))
let sig = b64(try! key.signature(for: Data("\(header).\(claims)".utf8)).rawRepresentation)
let args = CommandLine.arguments
var req = URLRequest(url: URL(string: "https://api.appstoreconnect.apple.com" + args[2])!)
req.httpMethod = args[1]
req.setValue("Bearer \(header).\(claims).\(sig)", forHTTPHeaderField: "Authorization")
if args.count > 3 { req.httpBody = Data(args[3].utf8); req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
let sem = DispatchSemaphore(value: 0)
URLSession.shared.dataTask(with: req) { data, resp, err in
    print((resp as? HTTPURLResponse)?.statusCode ?? -1)
    if let data { print(String(decoding: data, as: UTF8.self)) }
    if let err { print(err) }
    sem.signal()
}.resume()
sem.wait()
