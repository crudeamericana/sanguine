# Open Paradise local protocol, version 1

Paradise is a replaceable interface over user-controlled local state. This is a small independent-client contract, **not** a public federation API or authorization to control the machine. A client language, a valid signature and a compatible wire format do not grant privileges or establish personhood.

## Transport and negotiation

An explicitly launched trusted native host/fixture owns a private bidirectional JSON-lines channel. Each direction carries UTF-8 JSON objects, one line per request/response. Requests must use the exact canonical serialization below (including hello); native entry point rejects noncanonical or duplicate-key frames. Response ordering is not semantically significant. A line must end with LF; no framing on logs, command arguments, public URLs, credentials, arbitrary file paths or shell commands. The native host owns login and scopes, not the client. The Python reference reader accepts existing binary streams, not a URL; the test fixture is synthetic and separate from the owner host.

First send:

```json
{"kind":"protocol-hello","versions":[1]}
```

The supported response is:

```json
{"ok":true,"text":"Paradise local protocol","protocol":{"format":"paradise.local.v1","version":1,"capabilities":["community.read"],"transport":"private-json-lines"}}
```

An unknown version is rejected, never silently converted. Unknown advertised capabilities may be ignored; they do not unlock generic forwarding. The negotiated version remains fixed for the connection. A client must use only supported and advertised methods; the host independently checks its current authority on every request. Revocation and owner scope changes can deny a later request regardless of a previously advertised capability.

## Requests and responses

Every v1 request has exactly these fields:

```json
{"format":"paradise.local.v1","id":1,"method":"community.feed","params":{},"version":1}
```

Use positive safe integer IDs, increasing within a client connection. Only one outstanding request is required by this minimal client. A response carries the exact matching format/version/id and either `ok:true,result` (including null) or `ok:false,error:{"code":"..."}`. The allowed error codes are `invalid-request`, `scope-denied`, and `request-rejected`. Never display private diagnostic text, credential material or arbitrary host internals. The reference reader closes its logical session on malformed or mismatched responses.

| Method | Parameters | Capability |
|---|---|---|
| `community.feed` | Optional mode, query, limit and cursor | community.read |
| `community.portfolio` | actor; optional limit and cursor | community.read |
| `community.creation` | creationId | community.read |

IDs refer to stable content/actor identifiers from host-visible results, not arbitrary paths. Cursors are opaque continuation values returned by the same query; do not fabricate or reinterpret them. Enforce host visibility/permissions for every page. V1 is intentionally read-only. Creation, installation, publishing, identity linking, provider credentials, arbitrary terminal tasks, downloading, seeding and importing files remain separately authorized native workflows, **not** general-purpose protocol methods. Unsupported calls fail closed.

Reference client input/output bounds: request records use the 64 KiB canonical record bound and response frames have a 1 MiB client cap. The host can impose tighter limits and bounded result pages. Reject duplicate JSON keys, unsafe numbers and invalid UTF-8. A parent process provides a bounded lifecycle and timeout for the channel; the stdlib reader itself does not open network connections or launch arbitrary programs.

## Stable signed data

The existing signed social envelope is a separate stable record, not an IPC authentication credential. Its exact v1 fields are `version,actor,publicKey,kind,payload,nonce,signature`. Ed25519 public keys are 32-byte lowercase hexadecimal; `actor` is SHA-256 of the **raw public key bytes**, lower-case hexadecimal (not a hash of the hex text). Nonce is 16-byte lowercase hex. Signature is 64-byte lowercase hex. The signed bytes are:

```
UTF8("paradise-social-envelope-v1\\0") || canonical({version,actor,publicKey,kind,payload,nonce})
```

Here `\\0` denotes one NUL byte, not the backslash-plus-zero text. Record ID is SHA-256 of the canonical full envelope including signature. Public-key possession and signature validity establish only key provenance. Trusted host state separately validates actor registration, scoped authority, one-use nonce, target and replay, exact review evidence, archive visibility and revocation.

Canonical serialization uses compact UTF-8 JSON, recursive object-key ordering by UTF-16 code units (not locale or Unicode code point ordering), native JSON escapes, no floating-point/non-finite values or negative zero, only safe integers −(2^53−1)..2^53−1. String values cannot contain lone surrogates; object-key serialization follows JS JSON escaping for lone surrogate keys. Bounds: 8,192 visited values, depth at most 24, 2,048 array entries, 256 keys per object, 128 UTF-16 code units per key, 32,768 per string, 65,536 encoded bytes. Keys `__proto__`, `constructor`, and `prototype` are forbidden. A signed payload must be a plain JSON object. JSON transport is not a substitute for verifying signed canonical bytes.

Publish and repository history preserve existing exact immutable release/ancestry IDs, content byte hashes, signed consent and independent review semantics. Widget and portable layout manifests have their own versioned data formats, bounds and approval domains: see [application framework](../packages/app-framework/README.md) and [intelligent canvas](intelligent-canvas.md). Do not reinterpret them as arbitrary mutable signed JSON. A compatible client must not silently rewrite or re-sign another author's records. No raw vault keys, recovery keys, OAuth tokens, private recall, private layouts or draft paths are exported by this protocol. Portable layout and artifact file export remains a separately reviewed host action; source/hash/license/ancestry and fallback must remain exact, with unsupported runtimes inert.

## Independent reference and conformance

`tools/protocol/reference-client.py` implements the reader in Python's standard library; no native UI framework or JS client wrapper. `vectors.json` contains canonical byte and SHA-256 fixtures including non-BMP ordering, integer limits and escaping, plus a synthetic public Ed25519 signature and exact domain-separated preimage. `test_reference.py` checks those vectors, invalid framing and capability/response binding, verifies the signature independently using OpenSSL (required for the test, not the reference reader), then exercises the actual bounded JS synthetic fixture through a separate process. Run:

```sh
python3 tools/protocol/test_reference.py
```

This is an implemented read-only v1 compatibility surface, not an assertion that other native frontends are already implemented. Actual Mac packaging, real account credentials, live peer exchange, public federation and unsupported executable runtimes must pass their own separate gates. Only completed conformance runs count as evidence.
