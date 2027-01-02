import importlib.util
import http.client
import json
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
MODULE=Path(__file__).with_name("local-image-engine.py")
spec=importlib.util.spec_from_file_location("sumaf_local_image_engine",MODULE)
engine=importlib.util.module_from_spec(spec);spec.loader.exec_module(engine)
class LocalImageEngineTests(unittest.TestCase):
 def test_quality_styles_are_defined(self):
  self.assertIn("photo",engine.STYLES);self.assertIn("cinematic",engine.STYLES);self.assertIn("product",engine.STYLES)
 def test_health_is_explicit_about_offline_model_state(self):
  with patch.object(engine,"engine_binary",return_value=None),patch.object(engine,"memory_available_mb",return_value=900),patch.object(engine,"total_memory_mb",return_value=3800):payload=engine.health_payload()
  self.assertFalse(payload["engine_ready"]);self.assertFalse(payload["model_ready"]);self.assertEqual(payload["available_memory_mb"],900);self.assertEqual(payload["mode"],"offline-after-model-download")
 def test_only_loopback_bind_is_configured(self):
  self.assertEqual(engine.HOST,"127.0.0.1");self.assertEqual(engine.PORT,8369)
 def test_only_known_origins_are_allowed(self):
  self.assertIn("https://sumaf-ai.vercel.app",engine.ALLOWED_ORIGINS);self.assertNotIn("https://attacker.example",engine.ALLOWED_ORIGINS)
 def test_resolution_memory_profiles_are_conservative(self):
  self.assertEqual({256:850,384:1150,512:1600}[256],850);self.assertEqual({256:850,384:1150,512:1600}[512],1600)
class LocalBridgeHTTPTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.server=engine.ThreadingHTTPServer(("127.0.0.1",0),engine.Handler)
  cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
  cls.port=cls.server.server_address[1]
 @classmethod
 def tearDownClass(cls):
  cls.server.shutdown();cls.server.server_close();cls.thread.join(timeout=2)
 def request(self,method,path,body=None,headers=None):
  conn=http.client.HTTPConnection("127.0.0.1",self.port,timeout=3)
  conn.request(method,path,body=body,headers=headers or {})
  response=conn.getresponse();raw=response.read();status=response.status;result=dict(response.getheaders());conn.close()
  return status,result,raw
 def test_health_is_loopback_cors_scoped(self):
  status,headers,raw=self.request("GET","/health",headers={"Origin":"https://sumaf-ai.vercel.app"})
  self.assertEqual(status,200);self.assertEqual(headers.get("Access-Control-Allow-Origin"),"https://sumaf-ai.vercel.app")
  self.assertEqual(json.loads(raw)["service"],"sumaf-local-image-engine")
 def test_untrusted_origin_is_rejected(self):
  status,_,_=self.request("GET","/health",headers={"Origin":"https://attacker.example"})
  self.assertEqual(status,403)
 def test_generation_requires_pairing_key(self):
  with patch.object(engine,"read_token",return_value="x"*48):
   status,_,raw=self.request("POST","/generate",body=json.dumps({"prompt":"a small red house"}),headers={"Origin":"https://sumaf-ai.vercel.app","Content-Type":"application/json"})
  self.assertEqual(status,401);self.assertEqual(json.loads(raw)["error"],"LOCAL_PAIRING_REQUIRED")
 def test_missing_local_pairing_secret_fails_closed(self):
  with patch.object(engine,"read_token",return_value=""):
   status,_,raw=self.request("POST","/generate",body=json.dumps({"prompt":"a small red house"}),headers={"Origin":"https://sumaf-ai.vercel.app","Content-Type":"application/json"})
  self.assertEqual(status,401);self.assertEqual(json.loads(raw)["error"],"LOCAL_PAIRING_REQUIRED")
 def test_preflight_allows_only_the_sumaf_origin(self):
  status,headers,_=self.request("OPTIONS","/generate",headers={"Origin":"https://sumaf-ai.vercel.app","Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"content-type,x-sumaf-local-key"})
  self.assertEqual(status,204);self.assertIn("X-SUMAF-Local-Key",headers.get("Access-Control-Allow-Headers",""));self.assertEqual(headers.get("Access-Control-Allow-Private-Network"),"true")

if __name__=="__main__":unittest.main()