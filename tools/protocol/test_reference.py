#!/usr/bin/env python3
"""Protocol conformance tests, including independent reader against JS fixture."""
import importlib.util
import io
import json
import pathlib
import subprocess
import tempfile
import shutil
import unittest

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("reference_client", HERE / "reference-client.py")
ref = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ref)
VECTORS = json.loads((HERE / "vectors.json").read_text(encoding="utf-8"))

def frames(*rows):
    return io.BytesIO(b"".join(json.dumps(row,separators=(",",":")).encode()+b"\n" for row in rows))

def hello(capabilities=("community.read",)):
    return {"ok":True,"text":"Paradise local protocol","protocol":{"format":ref.FORMAT,"version":1,"capabilities":list(capabilities),"transport":"private-json-lines"}}

def result(request_id, value):
    return {"format":ref.FORMAT,"version":1,"id":request_id,"ok":True,"result":value}

class ReferenceTests(unittest.TestCase):
    def test_canonical_vectors(self):
        for row in VECTORS["canonical"]:
            with self.subTest(row["name"]):
                self.assertEqual(ref.canonical(row["value"]), row["canonical"].encode("utf-8"))
                self.assertEqual(ref.digest(row["value"]), row["sha256"])
        self.assertEqual(len(ref.canonical(["x"*32768,"x"*32761])),65536)
        for invalid in [1.2, 9007199254740992, {"__proto__":1}, "\ud800", ["x"*32768]*2048, ["😀"*16384]]:
            with self.assertRaises(ref.ProtocolError):
                ref.canonical(invalid)

    def test_signed_vector_independent_openssl(self):
        vector = VECTORS["signed"]
        envelope = vector["envelope"]
        message = ref.envelope_bytes(envelope)
        self.assertEqual(message.hex(), vector["preimageHex"])
        self.assertEqual(ref.digest(envelope), vector["recordId"])
        openssl = shutil.which("openssl")
        self.assertIsNotNone(openssl, "OpenSSL required for independent signature conformance")
        # Public fixture only, no secret keys; disposable local files.
        with tempfile.TemporaryDirectory(prefix="paradise-public-vector-") as tmp:
            root = pathlib.Path(tmp)
            key = root / "pub.der"
            body = root / "message.bin"
            signature = root / "signature.bin"
            key.write_bytes(bytes.fromhex("302a300506032b6570032100"+envelope["publicKey"]))
            body.write_bytes(message)
            signature.write_bytes(bytes.fromhex(envelope["signature"]))
            command = [openssl,"pkeyutl","-verify","-pubin","-inkey",str(key),"-keyform","DER","-rawin","-in",str(body),"-sigfile",str(signature)]
            self.assertEqual(subprocess.run(command,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=5).returncode,0)
            body.write_bytes(message+b"!")
            self.assertNotEqual(subprocess.run(command,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=5).returncode,0)

    def test_parse_rejects_invalid_frames(self):
        for invalid in [b'{"x":1,"x":2}\n',b'{"x":NaN}\n',b'{"x":-0}\n',b'{"x":1.2}\n',b'{"x":9007199254740992}\n',b'{}',b'[]\n']:
            with self.assertRaises(ref.ProtocolError):
                ref.parse_line(invalid)

    def test_capabilities_and_binding(self):
        writer = io.BytesIO()
        client = ref.ProtocolClient(frames(hello(), result(1,{"items":[]})), writer)
        self.assertEqual(client.hello()["version"],1)
        self.assertEqual(client.call("community.feed",{}),{"items":[]})
        requests = [json.loads(x) for x in writer.getvalue().splitlines()]
        self.assertEqual(requests[0],{"kind":"protocol-hello","versions":[1]})
        self.assertEqual(requests[1],{"format":ref.FORMAT,"version":1,"id":1,"method":"community.feed","params":{}})
        with self.assertRaises(ref.ProtocolError):
            client.call("creation.confirm",{})
        denied = ref.ProtocolClient(frames(hello(())),io.BytesIO())
        denied.hello()
        with self.assertRaises(ref.ProtocolError):
            denied.call("community.feed",{})
        mismatched = ref.ProtocolClient(frames(hello(),result(2,None)),io.BytesIO())
        mismatched.hello()
        with self.assertRaises(ref.ProtocolError):
            mismatched.call("community.feed",{})
        with self.assertRaises(ref.ProtocolError):
            mismatched.call("community.feed",{})

    def test_actual_js_fixture(self):
        # Fixed existing repo fixture path; no user credentials or external network.
        p = subprocess.Popen(["node",str(HERE/"fixture.mjs")],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        try:
            client = ref.ProtocolClient(p.stdout,p.stdin)
            self.assertIn("community.read",client.hello()["capabilities"])
            result = client.call("community.feed",{})
            items = result["items"]
            self.assertTrue(items)
            post = items[0]
            self.assertEqual(post["type"], "publish")
            actor = post["author"]
            creation_id = post["creation"]["id"]
            portfolio = client.call("community.portfolio",{"actor":actor})
            self.assertEqual(portfolio["profile"]["actor"],actor)
            self.assertTrue(portfolio["portfolio"]["items"])
            creation = client.call("community.creation",{"creationId":creation_id})
            self.assertEqual(creation["id"],creation_id)
            self.assertIn("descriptor",creation)
            self.assertIn("preview",creation)
        finally:
            p.stdin.close()
            try: p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait(timeout=5)
            p.stdout.close()

if __name__ == "__main__":
    unittest.main()
