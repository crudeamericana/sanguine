// Trusted private-pipe credential store for the documented ChatGPT plan flow.
// No credentials in argv, environment, terminal output, or diagnostic messages.
// Security API references: https://developer.apple.com/documentation/security/ksecusedataprotectionkeychain
// https://developer.apple.com/documentation/security/updating-and-deleting-keychain-items
import Foundation
import CoreFoundation
#if os(macOS)
import Security
import Darwin
#else
import Glibc
#endif

private let maxRecord = 512 * 1024
private let maxRequest = maxRecord + 1024
private let knownScopes: Set<String> = ["openid","profile","email","offline_access","resource.invoke","chatgpt.tokens.use.direct"]
private enum StoreError: Error { case invalid, unavailable }
private func exact(_ o: [String: Any], _ fields: [String]) -> Bool { Set(o.keys) == Set(fields) }
private func ascii(_ v: Any?, _ cap: Int) -> String? {
    guard let s = v as? String, !s.isEmpty, s.utf8.count <= cap,
          s.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 }) else { return nil }
    return s
}
private func bool(_ v: Any?) -> Bool? {
    guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
    return n.boolValue
}
private func integer(_ v: Any?) -> Int64? {
    guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
    let x = n.doubleValue
    guard x.isFinite, x >= 0, x <= 9_007_199_254_740_991, x.rounded(.towardZero) == x else { return nil }
    return Int64(x)
}
private func matches(_ s: String, _ pattern: String) -> Bool {
    s.range(of: pattern, options: .regularExpression) != nil
}
private func validate(_ r: Any) throws -> [String: Any] {
    guard let o = r as? [String: Any], exact(o, ["version","hostId","accounts"]),
          integer(o["version"]) == 1, let host = ascii(o["hostId"], 64),
          matches(host, "^urn:uuid:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$"),
          let accounts = o["accounts"] as? [[String: Any]], accounts.count <= 8 else { throw StoreError.invalid }
    var clients = Set<String>(), labels = Set<String>()
    for a in accounts {
        guard exact(a, ["clientId","identity","scopes","expiresAt","sharing","credentials","label"]),
              let client = ascii(a["clientId"], 256), matches(client, "^oaiapp_[a-zA-Z0-9_-]+$"), clients.insert(client).inserted,
              let identity = a["identity"] as? [String: Any], exact(identity, ["issuer","subject"]),
              identity["issuer"] as? String == "https://auth.openai.com", ascii(identity["subject"], 512) != nil,
              let label = a["label"] as? String, matches(label, "^Account [1-9][0-9]{0,3}$"), labels.insert(label).inserted,
              let scopes = a["scopes"] as? [String], scopes.count <= knownScopes.count, Set(scopes).count == scopes.count,
              Set(scopes).isSubset(of: knownScopes), let expiry = integer(a["expiresAt"]), let sharing = bool(a["sharing"]) else { throw StoreError.invalid }
        if sharing {
            guard expiry > 0, scopes.contains("openid"), scopes.contains("resource.invoke"), scopes.contains("chatgpt.tokens.use.direct"),
                  let c = a["credentials"] as? [String: Any], exact(c, ["idToken","accessToken","refreshToken"]),
                  ascii(c["idToken"], 32768) != nil, ascii(c["accessToken"], 32768) != nil else { throw StoreError.invalid }
            if scopes.contains("offline_access") { guard ascii(c["refreshToken"], 32768) != nil else { throw StoreError.invalid } }
            else { guard c["refreshToken"] is NSNull else { throw StoreError.invalid } }
        } else {
            guard expiry == 0, scopes.isEmpty, a["credentials"] is NSNull else { throw StoreError.invalid }
        }
    }
    let data = try JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])
    guard data.count <= maxRecord else { throw StoreError.invalid }
    return o
}
private protocol Backend {
    func get() throws -> Data?
    func set(_ data: Data) throws
    func clear() throws
}
#if os(macOS)
private final class KeychainBackend: Backend {
    // Fixed owner-user namespace; no caller-supplied identifiers or keychain paths.
    private func selector() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "io.inseros.sanguine.chatgpt-plan",
            kSecAttrAccount as String: "owner-profile-store",
            kSecUseDataProtectionKeychain as String: true,
            kSecAttrSynchronizable as String: false
        ]
    }
    private func query() -> [String: Any] {
        var q = selector()
        // Never provoke an unexpected interactive credential prompt.
        q[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUIFail
        return q
    }
    func get() throws -> Data? {
        var q = query()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data, !data.isEmpty, data.count <= maxRecord else { throw StoreError.unavailable }
        return data
    }
    func set(_ data: Data) throws {
        guard !data.isEmpty, data.count <= maxRecord else { throw StoreError.invalid }
        // Replace the entire record atomically, without delete-then-add.
        let status = SecItemUpdate(query() as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw StoreError.unavailable }
        var item = selector()
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        // If an unexpected concurrent add occurs, reject; host owns process lease.
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw StoreError.unavailable }
    }
    func clear() throws {
        let status = SecItemDelete(query() as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw StoreError.unavailable }
    }
}
#endif
private final class SyntheticBackend: Backend {
    private var value: Data?
    func get() throws -> Data? { value }
    func set(_ data: Data) throws { value = data }
    func clear() throws { value = nil }
}
private func run(_ request: Any, backend: Backend) throws -> [String: Any] {
    guard let q = request as? [String: Any], let command = q["command"] as? String else { throw StoreError.invalid }
    switch command {
    case "get":
        guard exact(q, ["command"]) else { throw StoreError.invalid }
        guard let data = try backend.get() else { return ["ok": true, "record": NSNull()] }
        guard data.count <= maxRecord else { throw StoreError.invalid }
        return ["ok": true, "record": try validate(JSONSerialization.jsonObject(with: data))]
    case "set":
        guard exact(q, ["command","record"]), let record = q["record"] else { throw StoreError.invalid }
        let normalized = try validate(record)
        let data = try JSONSerialization.data(withJSONObject: normalized, options: [.sortedKeys])
        try backend.set(data)
        return ["ok": true]
    case "clear":
        guard exact(q, ["command"]) else { throw StoreError.invalid }
        try backend.clear()
        return ["ok": true]
    default: throw StoreError.invalid
    }
}
private func inputFromPipe() throws -> Any {
    var data = Data()
    while true {
        let chunk = try FileHandle.standardInput.read(upToCount: 4096) ?? Data()
        if chunk.isEmpty { break }
        guard data.count + chunk.count <= maxRequest else { throw StoreError.invalid }
        data.append(chunk)
    }
    guard data.last == 10, data.dropLast().allSatisfy({ $0 != 10 && $0 != 13 }), !data.dropLast().isEmpty else { throw StoreError.invalid }
    return try JSONSerialization.jsonObject(with: Data(data.dropLast()))
}
private func privateChannel(_ fd: Int32) -> Bool {
    var s = stat()
    guard fstat(fd, &s) == 0 else { return false }
    let kind = s.st_mode & mode_t(S_IFMT)
    if kind == mode_t(S_IFIFO) { return true }
    // Node/libuv may use connected AF_UNIX socketpairs for stdio pipes.
    guard kind == mode_t(S_IFSOCK) else { return false }
    var local = sockaddr_storage(), peer = sockaddr_storage()
    var localLength = socklen_t(MemoryLayout<sockaddr_storage>.size)
    var peerLength = socklen_t(MemoryLayout<sockaddr_storage>.size)
    let localStatus = withUnsafeMutablePointer(to: &local) { p in
        p.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &localLength) }
    }
    let peerStatus = withUnsafeMutablePointer(to: &peer) { p in
        p.withMemoryRebound(to: sockaddr.self, capacity: 1) { getpeername(fd, $0, &peerLength) }
    }
    return localStatus == 0 && peerStatus == 0 &&
        Int32(local.ss_family) == AF_UNIX && Int32(peer.ss_family) == AF_UNIX
}
private func emit(_ response: [String: Any]) throws {
    var bytes = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys])
    guard bytes.count <= maxRequest else { throw StoreError.invalid }
    bytes.append(10)
    try FileHandle.standardOutput.write(contentsOf: bytes)
}
private func syntheticTest() throws {
    let backend = SyntheticBackend()
    let signedOut: [String: Any] = ["clientId":"oaiapp_fixture","identity":["issuer":"https://auth.openai.com","subject":"opaque-fixture"],"scopes":[],"expiresAt":0,"sharing":false,"credentials":NSNull(),"label":"Account 1"]
    var account = signedOut
    account["scopes"] = ["openid","resource.invoke","chatgpt.tokens.use.direct","offline_access"]
    account["expiresAt"] = 10000
    account["sharing"] = true
    account["credentials"] = ["idToken":"synthetic.id","accessToken":"synthetic.access","refreshToken":"synthetic.refresh"]
    var record: [String: Any] = ["version":1,"hostId":"urn:uuid:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee","accounts":[account]]
    guard try run(["command":"get"],backend:backend)["record"] is NSNull else { throw StoreError.invalid }
    _ = try run(["command":"set","record":record],backend:backend)
    guard let got = try run(["command":"get"],backend:backend)["record"] as? [String: Any],
          NSDictionary(dictionary: got).isEqual(to: record) else { throw StoreError.invalid }
    var second = signedOut
    second["clientId"] = "oaiapp_fixture_second"; second["label"] = "Account 2"
    // Separate provider registrations can legitimately share an opaque subject.
    record["accounts"] = [signedOut,second]
    _ = try run(["command":"set","record":record],backend:backend)
    var bad = record
    bad["accounts"] = Array(repeating: signedOut, count: 9)
    do { _ = try run(["command":"set","record":bad],backend:backend); throw StoreError.unavailable } catch StoreError.invalid {}
    guard let preserved = try run(["command":"get"],backend:backend)["record"] as? [String: Any],
          NSDictionary(dictionary: preserved).isEqual(to: record) else { throw StoreError.invalid }
    _ = try run(["command":"clear"],backend:backend)
    guard try run(["command":"get"],backend:backend)["record"] is NSNull else { throw StoreError.invalid }
    try emit(["ok":true,"synthetic":true])
}
do {
    if CommandLine.arguments.count == 2 && CommandLine.arguments[1] == "--synthetic-test" {
        try syntheticTest()
    } else {
        // Production protocol only operates over private parent-owned pipes.
        guard CommandLine.arguments.count == 1, privateChannel(STDIN_FILENO), privateChannel(STDOUT_FILENO) else { exit(2) }
        #if os(macOS)
        try emit(run(inputFromPipe(), backend: KeychainBackend()))
        #else
        throw StoreError.unavailable
        #endif
    }
} catch {
    // No error description, record, token, path, account ID, or keychain status.
    if privateChannel(STDOUT_FILENO) { try? emit(["ok":false,"error":"credential store unavailable"]) }
    exit(1)
}
