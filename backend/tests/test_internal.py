"""Run the real internal configuration separately from the demo application's module globals."""
import subprocess
import sys
import unittest
from pathlib import Path


class InternalDeployment(unittest.TestCase):
    def test_isolated_accounts(self):
        suite = Path(__file__).with_name("internal_checks.py")
        result = subprocess.run([sys.executable, "-X", "utf8", str(suite)], cwd=suite.parents[1],
                                capture_output=True, encoding="utf8", timeout=120)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
