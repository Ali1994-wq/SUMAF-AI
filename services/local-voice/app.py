import os, io, sqlite3, uuid, secrets
from contextlib import contextmanager
from typing import Optional
import numpy as np
import soundfile as sf
import librosa
from cryptography.fernet import Fernet
from fastapi import FastAPI, UploadFile, File, Form, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from resemblyzer import VoiceEncoder, preprocess_wav

TOKEN=os.environ.get("VOICE_SERVICE_TOKEN","")
KEY=os.environ.get("VOICE_ENCRYPTION_KEY","")
DB_PATH=os.environ.get("VOICE_DB_PATH","/data/voice.sqlite3")
THRESHOLD=float(os.environ.get("VOICE_SIMILARITY_THRESHOLD","0.76"))
if not TOKEN or not KEY:
    raise RuntimeError("VOICE_SERVICE_TOKEN and VOICE_ENCRYPTION_KEY are required")
fernet=Fernet(KEY.encode())
encoder=None
app=FastAPI(title="SUMAF AI Local Voice Engine", version="0.1.0")
origins=[x.strip() for x in os.environ.get("VOICE_CORS_ORIGINS","http://localhost:5173,http://127.0.0.1:5173,https://sumaf-ai.vercel.app").split(",") if x.strip()]
app.add_middleware(CORSMiddleware,allow_origins=origins,allow_methods=["GET","POST","DELETE"],allow_headers=["Authorization","Content-Type","X-SUMAF-User-ID"])

class PrivateNetworkAccessMiddleware:
    """Allow explicitly trusted HTTPS origins to call this loopback service."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request_headers = dict(scope.get("headers", []))
        origin = request_headers.get(b"origin", b"").decode("latin1")
        wants_private_network = request_headers.get(
            b"access-control-request-private-network", b""
        ).lower() == b"true"
        async def send_with_private_network_header(message):
            if (message["type"] == "http.response.start"
                    and wants_private_network and origin in origins):
                headers = list(message.get("headers", []))
                headers.append((b"access-control-allow-private-network", b"true"))
                message = {**message, "headers": headers}
            await send(message)
        await self.app(scope, receive, send_with_private_network_header)

# Added outside CORS so the PNA response header is present on CORS preflights.
app.add_middleware(PrivateNetworkAccessMiddleware)

@contextmanager
def database():
    os.makedirs(os.path.dirname(DB_PATH) or ".",exist_ok=True)
    conn=sqlite3.connect(DB_PATH)
    conn.row_factory=sqlite3.Row
    try:
        conn.execute("""CREATE TABLE IF NOT EXISTS speakers(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,display_name TEXT NOT NULL,speaker_type TEXT NOT NULL CHECK(speaker_type IN ('owner','person')),embedding BLOB NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP)""")
        conn.execute("CREATE INDEX IF NOT EXISTS speakers_user_idx ON speakers(user_id)")
        yield conn
    finally: conn.close()

def authenticate(authorization: Optional[str], user_id: Optional[str]):
    if not authorization or not secrets.compare_digest(authorization, "Bearer "+TOKEN):
        raise HTTPException(401,"Invalid voice service token")
    if not user_id or len(user_id)>128:
        raise HTTPException(400,"Authenticated SUMAF user ID is required")
    return user_id

def get_encoder():
    global encoder
    if encoder is None: encoder=VoiceEncoder(device="cpu")
    return encoder

async def read_audio(upload: UploadFile):
    raw=await upload.read(12*1024*1024+1)
    if len(raw)>12*1024*1024: raise HTTPException(413,"Audio file too large (12 MB max)")
    try:
        audio,sr=sf.read(io.BytesIO(raw),dtype="float32",always_2d=False)
        if audio.ndim==2: audio=audio.mean(axis=1)
        if sr!=16000: audio=librosa.resample(audio,orig_sr=sr,target_sr=16000)
        if len(audio)<16000: raise ValueError("At least one second of audio is required")
        if len(audio)>16000*180: raise ValueError("Audio longer than 3 minutes")
        return preprocess_wav(audio,source_sr=16000)
    except Exception as exc: raise HTTPException(400,"Unsupported or invalid audio: "+str(exc))

def embedding(audio):
    vector=get_encoder().embed_utterance(audio).astype(np.float32)
    return vector/(np.linalg.norm(vector)+1e-12)

def known_speakers(user_id):
    with database() as conn: rows=conn.execute("SELECT id,display_name,speaker_type,embedding FROM speakers WHERE user_id=?",(user_id,)).fetchall()
    result=[]
    for row in rows:
        try: vector=np.frombuffer(fernet.decrypt(row["embedding"]),dtype=np.float32)
        except Exception: continue
        result.append((row["id"],row["display_name"],row["speaker_type"],vector))
    return result

def match(vector, known):
    if not known: return {"speaker_id":None,"name":"متحدث غير معروف","speaker_type":"unknown","confidence":0.0}
    scores=[float(np.dot(vector,item[3])) for item in known]
    best=int(np.argmax(scores)); score=scores[best]
    if score<THRESHOLD: return {"speaker_id":None,"name":"متحدث غير معروف","speaker_type":"unknown","confidence":round(score,3)}
    item=known[best]
    return {"speaker_id":item[0],"name":item[1],"speaker_type":item[2],"confidence":round(score,3)}

@app.get("/health")
def health(): return {"status":"ok","engine":"resemblyzer-cpu","storage":"encrypted-local"}

@app.get("/v1/speakers")
def list_speakers(authorization:Optional[str]=Header(None),x_sumaf_user_id:Optional[str]=Header(None)):
    user=authenticate(authorization,x_sumaf_user_id)
    with database() as conn:
        rows=conn.execute("SELECT id,display_name,speaker_type,created_at FROM speakers WHERE user_id=? ORDER BY created_at",(user,)).fetchall()
    return {"speakers":[dict(r) for r in rows]}

@app.post("/v1/speakers")
async def enroll(name:str=Form(...),speaker_type:str=Form(...),consent:bool=Form(...),samples:list[UploadFile]=File(...),authorization:Optional[str]=Header(None),x_sumaf_user_id:Optional[str]=Header(None)):
    user=authenticate(authorization,x_sumaf_user_id)
    if not consent: raise HTTPException(400,"Explicit speaker consent is required")
    if speaker_type not in ("owner","person"): raise HTTPException(400,"speaker_type must be owner or person")
    if not name.strip() or len(name)>80: raise HTTPException(400,"Invalid speaker name")
    if not 1<=len(samples)<=8: raise HTTPException(400,"Provide 1 to 8 separate voice samples")
    # Avoid replacing or deleting an existing owner fingerprint on repeat taps.
    if speaker_type=="owner":
        with database() as conn:
            existing=conn.execute(
                "SELECT id,display_name,speaker_type,created_at FROM speakers WHERE user_id=? AND speaker_type='owner' ORDER BY created_at LIMIT 1",
                (user,)
            ).fetchone()
        if existing:
            return {**dict(existing),"name":existing["display_name"],"samples":0,
                    "stored":"encrypted_embedding_only","already_enrolled":True}

    vectors=[]
    for sample in samples: vectors.append(embedding(await read_audio(sample)))
    vector=np.mean(vectors,axis=0); vector=vector/(np.linalg.norm(vector)+1e-12)
    sid=str(uuid.uuid4())
    with database() as conn:
        # Serialize the final check + insert to prevent concurrent duplicate owner rows.
        conn.execute("BEGIN IMMEDIATE")
        if speaker_type=="owner":
            existing=conn.execute(
                "SELECT id,display_name,speaker_type,created_at FROM speakers WHERE user_id=? AND speaker_type='owner' ORDER BY created_at LIMIT 1",
                (user,)
            ).fetchone()
            if existing:
                conn.commit()
                return {**dict(existing),"name":existing["display_name"],"samples":0,
                        "stored":"encrypted_embedding_only","already_enrolled":True}
        conn.execute("INSERT INTO speakers(id,user_id,display_name,speaker_type,embedding) VALUES(?,?,?,?,?)",(sid,user,name.strip(),speaker_type,fernet.encrypt(vector.tobytes())))
        conn.commit()
    return {"id":sid,"name":name.strip(),"speaker_type":speaker_type,"samples":len(vectors),"stored":"encrypted_embedding_only","already_enrolled":False}

@app.post("/v1/identify")
async def identify(audio:UploadFile=File(...),authorization:Optional[str]=Header(None),x_sumaf_user_id:Optional[str]=Header(None)):
    user=authenticate(authorization,x_sumaf_user_id)
    return match(embedding(await read_audio(audio)),known_speakers(user))

@app.post("/v1/diarize")
async def diarize(audio:UploadFile=File(...),authorization:Optional[str]=Header(None),x_sumaf_user_id:Optional[str]=Header(None)):
    user=authenticate(authorization,x_sumaf_user_id)
    wav=await read_audio(audio); known=known_speakers(user)
    duration=len(wav)/16000
    if duration<1.5: return {"segments":[{"start":0.0,"end":round(duration,2),**match(embedding(wav),known)}],"method":"windowed-speaker-embedding"}
    win=2.0; hop=1.0; segments=[]
    starts=np.arange(0,max(0,duration-win)+0.001,hop).tolist()
    if not starts: starts=[0.0]
    for start in starts:
        end=min(duration,start+win)
        vector=embedding(wav[int(start*16000):int(end*16000)])
        segments.append({"start":round(start,2),"end":round(end,2),**match(vector,known)})
    return {"segments":segments,"method":"windowed-speaker-embedding","warning":"Experimental diarization; overlapping speech and short turns may be missed."}

@app.delete("/v1/speakers/{speaker_id}")
def delete_speaker(speaker_id:str,authorization:Optional[str]=Header(None),x_sumaf_user_id:Optional[str]=Header(None)):
    user=authenticate(authorization,x_sumaf_user_id)
    with database() as conn:
        cur=conn.execute("DELETE FROM speakers WHERE id=? AND user_id=?",(speaker_id,user)); conn.commit()
    if cur.rowcount==0: raise HTTPException(404,"Speaker not found")
    return {"deleted":True,"id":speaker_id}
