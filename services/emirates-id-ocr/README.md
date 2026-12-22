# ModuIQ Self-Hosted Emirates ID OCR (PaddleOCR)

Optional container for high-accuracy **Arabic + English** Emirates ID scanning inside your own UAE region/network (ephemeral RAM-only processing — scans are never persisted to disk).

ModuIQ's web app already includes a zero-cost **in-browser OCR & MRZ scanner** (`tesseract.js`) that works without running this container. Deploy this service when you need stronger Arabic front-card accuracy.

## Run with Docker

```bash
docker build -t moduiq-eid-ocr ./services/emirates-id-ocr
docker run --rm -p 8090:8090 moduiq-eid-ocr
```

## Endpoints
- `GET /health`
- `POST /scan` (`multipart/form-data`: `front`, `back`, optional `include_arabic=true`)
