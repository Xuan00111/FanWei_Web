"""V3 registration contract using a mock HTTP server; no real OA calls."""
import base64
import json
import unittest

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

import test_workflow  # Initialize isolated test settings before application imports.
from app.platform.e9 import PushError
from app.platform.e9_registration import register_application


class E9RegistrationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048).public_key()
        cls.spk = base64.b64encode(key.public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
        cls.body = {"status": True, "code": 0, "secrit": "dummy-registration-secret", "spk": cls.spk}

    def test_v3_registration_only_and_cpk(self):
        requests = []
        def handler(req):
            requests.append(req)
            return httpx.Response(200, json=self.body)
        with httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False) as client:
            result = register_application(client, "https://oa.example.invalid/", "OA")
        self.assertEqual(len(requests), 1)
        req = requests[0]
        self.assertEqual(str(req.url), "https://oa.example.invalid/api/ec/dev/auth/regist")
        self.assertEqual(req.method, "POST")
        self.assertEqual(req.headers["Content-Type"], "application/x-www-form-urlencoded; charset=utf-8")
        self.assertEqual(req.headers["appid"], "OA")
        key = serialization.load_der_public_key(base64.b64decode(req.headers["cpk"]))
        self.assertEqual(key.key_size, 2048)
        self.assertEqual(req.content, b"")
        self.assertEqual(result.spk, self.spk)
        self.assertEqual(result.secrit, self.body["secrit"])
        self.assertNotIn(result.secrit, repr(result))

    def test_duplicate_status_does_not_confirm_registration(self):
        def handler(req):
            body = '{"status":false,' + json.dumps(self.body)[1:]
            return httpx.Response(200, text=body)
        with httpx.Client(transport=httpx.MockTransport(handler)) as client:
            with self.assertRaises(PushError):
                register_application(client, "https://oa.example.invalid", "OA")

    def test_v3_invalid_or_conflicting_response(self):
        for extra in ({"status": False}, {"code": -1}, {"secret":"different"},
                      {"secrit":""}, {"secrit":"line\nbreak"}, {"spk":"invalid"},
                      {"status": True,"code":True}):
            with httpx.Client(transport=httpx.MockTransport(
                    lambda req: httpx.Response(200, json={**self.body, **extra}))) as client:
                with self.assertRaises(PushError):
                    register_application(client, "https://oa.example.invalid", "OA")

    def test_insecure_or_unauthorized_destination_stops_before_request(self):
        with httpx.Client(transport=httpx.MockTransport(lambda req: self.fail("no network"))) as client:
            for url, appid in (("http://oa.example.invalid","OA"),
                               ("https://oa.example.invalid?x=1","OA"),
                               ("https://user@oa.example.invalid","OA"),
                               ("https://oa.example.invalid","OA\n")):
                with self.assertRaises(PushError):
                    register_application(client, url, appid)

    def test_network_failure_does_not_retry(self):
        calls = []
        def timeout(req):
            calls.append(req)
            raise httpx.ReadTimeout("uncertain")
        with httpx.Client(transport=httpx.MockTransport(timeout)) as client:
            with self.assertRaises(PushError):
                register_application(client, "https://oa.example.invalid", "OA")
        self.assertEqual(len(calls), 1)
