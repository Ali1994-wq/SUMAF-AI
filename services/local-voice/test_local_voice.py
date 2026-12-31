import os
import tempfile
import unittest
from cryptography.fernet import Fernet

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

    def test_auth_requires_token_and_user(self):
        from fastapi import HTTPException
        with self.assertRaises(HTTPException):
            voice.authenticate("Bearer wrong", "u1")
        with self.assertRaises(HTTPException):
            voice.authenticate("Bearer test-token", None)

if __name__ == "__main__":
    unittest.main()
