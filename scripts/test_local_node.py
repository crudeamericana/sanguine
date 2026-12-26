import pathlib, tempfile, unittest
from unittest.mock import patch
from local_node import LocalNode, NodePolicy

class LocalNodeTests(unittest.TestCase):
    def test_default_offline_and_no_implicit_start(self):
        with tempfile.TemporaryDirectory() as d:
            with patch("subprocess.Popen") as spawn:
                with LocalNode("/trusted/freenet",d,7509,7510) as n:
                    self.assertEqual(n.status()["state"],"offline")
                    for approval in (False, None, 1, "yes"):
                        with self.assertRaises(PermissionError): n.start(approved=approval)
                spawn.assert_not_called()

    def test_reject_unsafe_policy_and_public_peer(self):
        with tempfile.TemporaryDirectory() as d:
            for p in (NodePolicy(0),NodePolicy(64*1024*1024,0),NodePolicy(64*1024*1024,65535)):
                with self.assertRaises(ValueError): LocalNode("/trusted/freenet",d,7509,7510,policy=p)
            with self.assertRaises(ValueError):
                LocalNode("/trusted/freenet",d,7509,7510,gateway="example.com:7510,"+"a"*64)
    def test_private_directory_required(self):
        with tempfile.TemporaryDirectory() as d:
            pathlib.Path(d).chmod(0o755)
            with self.assertRaises(ValueError): LocalNode("/trusted/freenet",d,7509,7510)

if __name__ == "__main__": unittest.main()
