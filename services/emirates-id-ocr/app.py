"""
Optional Self-Hosted Emirates ID OCR Microservice (PaddleOCR + ICAO MRZ)
UAE PDPL-friendly design:
  - Processes images strictly in memory (RAM); never writes scans to disk.
  - Deploy inside your own UAE cloud region / Docker network.
  - Never send raw Emirates ID images to unapproved third-party services.
"""

from __future__ import annotations

import io
import re
from typing import Optional

import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from PIL import Image
from pydantic import BaseModel

try:
    from paddleocr import PaddleOCR
except ImportError:  # pragma: no cover
    PaddleOCR = None  # type: ignore

app = FastAPI(title="ModuIQ Emirates ID OCR (PaddleOCR)", version="1.0.0")

MAX_BYTES = 10 * 1024 * 1024
ALLOWED_TYPES = {"image/png", "image/jpeg", "image/webp"}
_ocr_en = None
_ocr_ar = None


def get_ocr(lang: str):
    global _ocr_en, _ocr_ar
    if PaddleOCR is None:
        raise HTTPException(
            status_code=503,
            detail="PaddleOCR is not installed in this container.",
        )
    if lang == "ar":
        if _ocr_ar is None:
            _ocr_ar = PaddleOCR(use_angle_cls=True, lang="ar", show_log=False)
        return _ocr_ar
    if _ocr_en is None:
        _ocr_en = PaddleOCR(use_angle_cls=True, lang="en", show_log=False)
    return _ocr_en


class OcrExtractResponse(BaseModel):
    front_text: str = ""
    back_text: str = ""
    emirates_id: Optional[str] = None
    full_name: Optional[str] = None
    nationality: Optional[str] = None
    date_of_birth: Optional[str] = None
    expiry_date: Optional[str] = None
    mrz_lines: list[str] = []


def run_ocr_in_memory(raw_bytes: bytes, lang: str = "en") -> list[str]:
    if len(raw_bytes) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="Image exceeds 10 MB limit.")
    try:
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid image file.") from exc
    arr = np.array(img)
    ocr = get_ocr(lang)
    res = ocr.ocr(arr, cls=True)
    lines: list[str] = []
    for block in res or []:
        for item in block or []:
            if item and len(item) >= 2 and item[1]:
                lines.append(str(item[1][0]).strip())
    return [l for l in lines if l]


@app.get("/health")
def health():
    return {"status": "ok", "paddleocr_loaded": PaddleOCR is not None}


@app.post("/scan", response_model=OcrExtractResponse)
async def scan_emirates_id(
    front: Optional[UploadFile] = File(default=None),
    back: Optional[UploadFile] = File(default=None),
    include_arabic: bool = False,
):
    if front is None and back is None:
        raise HTTPException(
            status_code=400, detail="Upload at least a front or back image."
        )

    front_lines: list[str] = []
    back_lines: list[str] = []

    if front is not None:
        if front.content_type not in ALLOWED_TYPES:
            raise HTTPException(status_code=400, detail="Only PNG, JPEG, or WebP allowed.")
        data = await front.read()
        front_lines = run_ocr_in_memory(data, lang="ar" if include_arabic else "en")
        del data

    if back is not None:
        if back.content_type not in ALLOWED_TYPES:
            raise HTTPException(status_code=400, detail="Only PNG, JPEG, or WebP allowed.")
        data = await back.read()
        back_lines = run_ocr_in_memory(data, lang="en")
        del data

    front_text = "\n".join(front_lines)
    back_text = "\n".join(back_lines)

    eid_match = re.search(
        r"784[\s\-_.]?(\d{4})[\s\-_.]?(\d{7})[\s\-_.]?(\d)",
        f"{front_text}\n{back_text}",
    )
    emirates_id = (
        f"784-{eid_match.group(1)}-{eid_match.group(2)}-{eid_match.group(3)}"
        if eid_match
        else None
    )
    mrz_lines = [
        re.sub(r"[^A-Z0-9<]", "", l.upper())
        for l in back_lines
        if len(re.sub(r"\s+", "", l)) >= 24
    ][-3:]

    return OcrExtractResponse(
        front_text=front_text,
        back_text=back_text,
        emirates_id=emirates_id,
        mrz_lines=mrz_lines,
    )
