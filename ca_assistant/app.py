"""Local web app: chat with the CA assistant, upload documents, run the regime calculator."""

from __future__ import annotations

import asyncio
import json
import os
import re
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import anthropic
from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from .assistant import MODEL, SUPPORTED_SUFFIXES, Conversation
from .tax_calc import TaxInput, compare_regimes

DATA_DIR = Path(os.environ.get("CA_DATA_DIR", Path.home() / ".ca-assistant")).expanduser()
UPLOAD_DIR = DATA_DIR / "uploads"
INDEX_FILE = UPLOAD_DIR / "index.json"
PROFILE_FILE = DATA_DIR / "profile.md"
STATIC_DIR = Path(__file__).resolve().parent / "static"
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # a request to the API is capped at 32 MB in total



@asynccontextmanager
async def _lifespan(_app: FastAPI):
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(DATA_DIR, 0o700)
    yield


app = FastAPI(title="Personal CA Assistant", lifespan=_lifespan)
_lock = asyncio.Lock()
_state: dict = {}


def _documents() -> dict:
    if INDEX_FILE.exists():
        return json.loads(INDEX_FILE.read_text())
    return {}


def _save_documents(docs: dict) -> None:
    INDEX_FILE.write_text(json.dumps(docs, indent=2))


def _conversation() -> Conversation:
    if "conv" not in _state:
        profile = PROFILE_FILE.read_text(encoding="utf-8") if PROFILE_FILE.exists() else ""
        _state["conv"] = Conversation(anthropic.AsyncAnthropic(), profile)
        _state["sent_docs"] = set()
    return _state["conv"]


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/status")
def status() -> dict:
    return {
        "model": MODEL,
        "api_key_set": bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")),
        "profile_loaded": PROFILE_FILE.exists(),
        "data_dir": str(DATA_DIR),
    }


@app.get("/api/documents")
def list_documents() -> list[dict]:
    sent = _state.get("sent_docs", set())
    return [{"id": k, **v, "in_chat": k in sent} for k, v in _documents().items()]


@app.post("/api/documents")
async def upload(files: list[UploadFile]) -> list[dict]:
    docs = _documents()
    added = []
    for f in files:
        name = Path(f.filename or "document").name
        suffix = Path(name).suffix.lower()
        if suffix not in SUPPORTED_SUFFIXES:
            raise HTTPException(400, f"{name}: unsupported type. Use PDF, JSON, CSV, TXT or an image.")
        data = await f.read()
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(400, f"{name}: larger than 25 MB. Split the PDF or upload fewer pages.")
        doc_id = uuid.uuid4().hex[:12]
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", name)
        path = UPLOAD_DIR / f"{doc_id}-{safe}"
        path.write_bytes(data)
        os.chmod(path, 0o600)
        docs[doc_id] = {"name": name, "file": path.name, "bytes": len(data)}
        added.append({"id": doc_id, **docs[doc_id], "in_chat": False})
    _save_documents(docs)
    return added


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: str) -> dict:
    docs = _documents()
    meta = docs.pop(doc_id, None)
    if meta is None:
        raise HTTPException(404, "No such document")
    (UPLOAD_DIR / meta["file"]).unlink(missing_ok=True)
    _save_documents(docs)
    return {"deleted": doc_id}


class ChatRequest(BaseModel):
    message: str = Field(min_length=1)
    document_ids: list[str] = []


@app.post("/api/chat")
async def chat(req: ChatRequest) -> StreamingResponse:
    docs = _documents()
    conv = _conversation()
    sent: set = _state["sent_docs"]
    attachments = []
    for doc_id in req.document_ids:
        if doc_id in sent:
            continue  # already in the conversation; don't send it twice
        meta = docs.get(doc_id)
        if meta is None:
            raise HTTPException(404, f"Document {doc_id} not found")
        attachments.append((UPLOAD_DIR / meta["file"], meta["name"]))

    async def events():
        async with _lock:
            before = len(conv.messages)
            async for event in conv.send(req.message, attachments):
                yield f"data: {json.dumps(event)}\n\n"
            # Mark documents as sent only if the user turn stayed in history.
            if len(conv.messages) > before:
                sent.update(d for d in req.document_ids if d in docs)

    return StreamingResponse(events(), media_type="text/event-stream")


@app.post("/api/reset")
def reset() -> dict:
    _state.pop("conv", None)
    _state.pop("sent_docs", None)
    return {"ok": True}


class CalcRequest(BaseModel):
    salary: float = 0
    other_income: float = 0
    dividends: float = 0
    stcg_equity: float = 0
    ltcg_equity: float = 0
    ltcg_other: float = 0
    deductions_old: float = 0
    deductions_new: float = 0
    age: int = 30
    resident: bool = True


@app.post("/api/calculate")
def calculate(req: CalcRequest) -> dict:
    return compare_regimes(TaxInput(**req.model_dump()))


def main() -> None:
    import uvicorn

    host = os.environ.get("CA_HOST", "127.0.0.1")
    port = int(os.environ.get("CA_PORT", "8000"))
    print(f"Personal CA Assistant on http://{host}:{port}  (model {MODEL}, data in {DATA_DIR})")
    uvicorn.run(app, host=host, port=port)
