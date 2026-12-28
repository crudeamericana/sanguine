#!/usr/bin/env python3
"""Independent, stdlib-only Paradise protocol v1 reference reader.

Use already-open trusted private streams; never connects to a remote host,
launches a renderer, requests a private key or executes downloaded data.
"""
import hashlib
import json
import re

FORMAT = "paradise.local.v1"
VERSION = 1
MAX_RECORD = 65536
MAX_RESPONSE = 1024 * 1024
MAX_INTEGER = 9007199254740991
DOMAIN = b"paradise-social-envelope-v1\0"
READ_ONLY = {
    "community.feed": "community.read",
    "community.portfolio": "community.read",
    "community.creation": "community.read",
}

class ProtocolError(ValueError):
    pass

def require(condition, message):
    if not condition:
        raise ProtocolError(message)

def _utf16(s):
    return s.encode("utf-16-be", "surrogatepass")

def _quote(s, allow_surrogate_keys=False):
    # JS JSON.stringify escapes lone surrogate keys. String values reject them.
    if not allow_surrogate_keys:
        require(not any(0xD800 <= ord(c) <= 0xDFFF for c in s), "non-scalar string")
    quoted = json.dumps(s, ensure_ascii=False, separators=(",", ":"))
    return "".join("\\u%04x" % ord(c) if 0xD800 <= ord(c) <= 0xDFFF else c for c in quoted)

def canonical(value):
    """Canonical social record bytes (not arbitrary JSON transport bytes)."""
    nodes = 0
    size = 0
    parts = []
    def emit(piece):
        nonlocal size
        data = piece.encode("utf-8")
        size += len(data)
        require(size <= MAX_RECORD, "record byte limit")
        parts.append(data)
    def enc(v, depth):
        nonlocal nodes
        nodes += 1
        require(nodes <= 8192 and depth <= 24, "record bounds")
        if v is None: emit("null"); return
        if type(v) is bool: emit("true" if v else "false"); return
        if type(v) is int:
            require(abs(v) <= MAX_INTEGER, "integer bounds")
            emit(str(v)); return
        if type(v) is str:
            require(len(_utf16(v)) // 2 <= 32768, "string bounds")
            emit(_quote(v)); return
        if type(v) is list:
            require(len(v) <= 2048, "array bounds")
            emit("[")
            for i, item in enumerate(v):
                if i: emit(",")
                enc(item, depth + 1)
            emit("]"); return
        require(type(v) is dict and len(v) <= 256 and all(type(k) is str for k in v), "object bounds")
        emit("{")
        for i, key in enumerate(sorted(v, key=_utf16)):
            require(len(_utf16(key)) // 2 <= 128 and key not in ("__proto__", "constructor", "prototype"), "unsafe key")
            if i: emit(",")
            emit(_quote(key, True)); emit(":"); enc(v[key], depth + 1)
        emit("}")
    enc(value, 0)
    return b"".join(parts)

def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()

def envelope_bytes(envelope):
    fields = {"version","actor","publicKey","kind","payload","nonce","signature"}
    require(type(envelope) is dict and set(envelope) == fields, "envelope fields")
    require(type(envelope["version"]) is int and envelope["version"] == 1 and type(envelope["payload"]) is dict, "envelope version")
    for name, pattern in {"publicKey":r"[0-9a-f]{64}","actor":r"[0-9a-f]{64}","nonce":r"[0-9a-f]{32}","signature":r"[0-9a-f]{128}","kind":r"[a-z][a-z0-9.-]{0,63}"}.items():
        require(type(envelope[name]) is str and re.fullmatch(pattern, envelope[name]), "envelope field")
    require(hashlib.sha256(bytes.fromhex(envelope["publicKey"])).hexdigest() == envelope["actor"], "actor key binding")
    canonical(envelope)
    return DOMAIN + canonical({k:v for k,v in envelope.items() if k != "signature"})

def parse_line(raw, cap=MAX_RESPONSE):
    require(isinstance(raw, bytes) and 0 < len(raw) <= cap and raw.endswith(b"\n"), "invalid frame")
    def pairs(items):
        obj = {}
        for k,v in items:
            require(k not in obj, "duplicate JSON key")
            obj[k] = v
        return obj
    def bad(_): raise ProtocolError("unsupported number")
    def integer(s):
        require(s != "-0" and len(s) <= 17, "invalid integer")
        n = int(s)
        require(abs(n) <= MAX_INTEGER, "integer bounds")
        return n
    try:
        value = json.loads(raw[:-1].decode("utf-8"), object_pairs_hook=pairs,
                           parse_constant=bad, parse_float=bad, parse_int=integer)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ProtocolError("invalid JSON frame") from exc
    require(type(value) is dict, "object frame required")
    return value

class ProtocolClient:
    """Reader/writer must be binary trusted local streams; parent imposes timeout."""
    def __init__(self, reader, writer):
        self.reader, self.writer = reader, writer
        self.version = None
        self.capabilities = frozenset()
        self.counter = 0
        self.failed = False

    def _exchange(self, request):
        require(not self.failed, "connection closed")
        line = canonical(request) + b"\n"
        try:
            self.writer.write(line)
            self.writer.flush()
            return parse_line(self.reader.readline(MAX_RESPONSE + 1))
        except BaseException:
            self.failed = True
            raise

    def hello(self, versions=(1,)):
        require(self.version is None and not self.failed, "already negotiated")
        require(type(versions) in (list,tuple) and 0 < len(versions) <= 8 and all(type(x) is int and 0 < x <= MAX_INTEGER for x in versions), "invalid versions")
        response = self._exchange({"kind":"protocol-hello","versions":list(versions)})
        try:
            require(response.get("ok") is True and set(response) == {"ok","text","protocol"} and type(response.get("text")) is str, "version negotiation rejected")
            protocol = response.get("protocol")
            require(type(protocol) is dict and set(protocol) == {"format","version","capabilities","transport"} and type(protocol.get("version")) is int and protocol.get("version") == VERSION and VERSION in versions and protocol.get("format") == FORMAT and protocol.get("transport") == "private-json-lines", "unsupported protocol")
            caps = protocol.get("capabilities")
            require(type(caps) is list and len(caps) <= 32 and all(type(x) is str for x in caps) and len(set(caps)) == len(caps), "invalid capabilities")
            self.version, self.capabilities = VERSION, frozenset(caps)
            return dict(protocol)
        except BaseException:
            self.failed = True
            raise

    def call(self, method, params=None):
        require(self.version == VERSION and not self.failed, "negotiate first")
        require(method in READ_ONLY and READ_ONLY[method] in self.capabilities, "unsupported or ungranted method")
        params = {} if params is None else params
        require(type(params) is dict, "params object required")
        self.counter += 1
        require(self.counter <= MAX_INTEGER, "request ID exhausted")
        response = self._exchange({"format":FORMAT,"version":VERSION,"id":self.counter,"method":method,"params":params})
        try:
            require(response.get("format") == FORMAT and type(response.get("version")) is int and response.get("version") == VERSION and type(response.get("id")) is int and response.get("id") == self.counter and type(response.get("ok")) is bool, "response binding rejected")
            expected = {"format","version","id","ok","result" if response["ok"] else "error"}
            require(set(response) == expected, "response fields rejected")
            if response["ok"]:
                return response["result"]
            error = response["error"]
            require(type(error) is dict and set(error) == {"code"} and type(error["code"]) is str and re.fullmatch(r"[a-z][a-z0-9_.-]{0,63}",error["code"]), "error schema rejected")
        except BaseException:
            self.failed = True
            raise
        raise ProtocolError(error["code"])
