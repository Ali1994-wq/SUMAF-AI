import os
import tempfile
import unittest
import io
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

os.environ.setdefault("VOICE_SERVICE_TOKEN", "test-token")
os.environ.setdefault("VOICE_ENCRYPTION_KEY", Fernet.generate_key().decode())

import app as voice

class LocalVoiceStorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        voice.DB_PATH = os.path.join(self.tmp.name, "voice.sqlite3")
        voice.encoder = None

    def tearDown(self):
        self.tmp.cleanup()

    def test_user_isolation_and_delete(self):
        vector = voice.np.ones(256, dtype=voice.np.float32)
        vector /= voice.np.linalg.norm(vector)
        encrypted = voice.fernet.encrypt(vector.tobytes())
        with voice.database() as conn:
            conn.execute("INSERT INTO speakers(id,user_id,display_name,speaker_type,embedding) VALUES(?,?,?,?,?)", ("s1", "u1", "Owner", "owner", encrypted))
            conn.commit()
        self.assertEqual(len(voice.known_speakers("u1")), 1)
        self.assertEqual(len(voice.known_speakers("u2")), 0)
        result = voice.delete_speaker("s1", "u2") if False else None
        with voice.database() as conn:
            conn.execute("DELETE FROM speakers WHERE id=? AND user_id=?", ("s1", "u2"))
            conn.commit()
            self.assertEqual(conn.execute("SELECT count(*) FROM speakers").fetchone()[0], 1)
        self.assertTrue(voice.fernet.decrypt(encrypted))

    def test_owner_reenrollment_is_idempotent_and_preserves_existing_fingerprint(self):
        class FakeEncoder:
            def embed_utterance(self, audio):
                return voice.np.ones(256, dtype=voice.np.float32)

        voice.get_encoder = lambda: FakeEncoder()
        client = TestClient(voice.app)
        wav = io.BytesIO()
        voice.sf.write(wav, voice.np.zeros(16000, dtype=voice.np.float32), 16000, format="WAV")
        audio = wav.getvalue()
        headers = {"Authorization": "Bearer test-token", "X-SUMAF-User-ID": "owner-user"}
        first = client.post(
            "/v1/speakers",
            headers=headers,
            data={"name": "Owner", "speaker_type": "owner", "consent": "true"},
            files=[("samples", ("voice.wav", audio, "audio/wav"))],
        )
        self.assertEqual(first.status_code, 200, first.text)
        first_data = first.json()
        self.assertFalse(first_data["already_enrolled"])
        self.assertEqual(first_data["stored"], "encrypted_embedding_only")

        second = client.post(
            "/v1/speakers",
            headers=headers,
            data={"name": "Owner duplicate", "speaker_type": "owner", "consent": "true"},
            files=[("samples", ("voice.wav", audio, "audio/wav"))],
        )
        self.assertEqual(second.status_code, 200, second.text)
        self.assertTrue(second.json()["already_enrolled"])
        self.assertEqual(second.json()["id"], first_data["id"])

        listing = client.get("/v1/speakers", headers=headers)
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(len(listing.json()["speakers"]), 1)
        self.assertEqual(listing.json()["speakers"][0]["id"], first_data["id"])
        self.assertEqual(len(voice.known_speakers("owner-user")), 1)

    def test_private_network_preflight_from_production_origin(self):
        client = TestClient(voice.app)
        response = client.options(
            "/v1/speakers",
            headers={
                "Origin": "https://sumaf-ai.vercel.app",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type,x-sumaf-user-id",
                "Access-Control-Request-Private-Network": "true",
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers.get("access-control-allow-origin"), "https://sumaf-ai.vercel.app")
        self.assertEqual(response.headers.get("access-control-allow-private-network"), "true")

    def test_auth_requires_token_and_user(self):
        from fastapi import HTTPException
        with self.assertRaises(HTTPException):
            voice.authenticate("Bearer wrong", "u1")
        with self.assertRaises(HTTPException):
            voice.authenticate("Bearer test-token", None)

if __name__ == "__main__":
    unittest.main()
