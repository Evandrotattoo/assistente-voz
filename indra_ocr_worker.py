import base64
import json
import os
import re
import sys
import tempfile
import time

import indra_ocr


def extract_payment_entities(text: str) -> dict:
    """Extract Brazilian boletos (47/48 digits), Pix EMV payloads, values and due dates from OCR text."""
    raw = text or ""
    compact = re.sub(r"\s+", " ", raw)

    # 1. Pix Copia e Cola (EMV BR Code starts with 000201)
    pix_codes = re.findall(r"000201[0-9A-Za-z\.\-\+\/=@:_ ]{28,280}", compact)
    pix_clean = [re.sub(r"\s+", "", p) for p in pix_codes]

    # 2. Linha digitável de boleto bancário (47 dígitos) ou arrecadação/concessionária (48 dígitos)
    boletos = []
    # Pattern with dots/spaces commonly printed on Brazilian boletos
    boleto_patterns = [
        r"\b\d{5}[\.\s]?\d{5}[\s\.\-]?\d{5}[\.\s]?\d{6}[\s\.\-]?\d{5}[\.\s]?\d{6}[\s\.\-]?\d[\s\.\-]?\d{14}\b",
        r"\b\d{11,12}[\s\-]?\d[\s\-]?\d{11,12}[\s\-]?\d[\s\-]?\d{11,12}[\s\-]?\d[\s\-]?\d{11,12}[\s\-]?\d\b",
        r"\b\d{47,48}\b",
    ]
    seen_digits = set()
    for pat in boleto_patterns:
        for m in re.findall(pat, compact):
            digits = re.sub(r"\D", "", m)
            if len(digits) in (47, 48) and digits not in seen_digits:
                seen_digits.add(digits)
                boletos.append(digits)

    # 3. Values (R$ ...) and dates (DD/MM/YYYY)
    values = re.findall(r"R\$\s*\d{1,3}(?:\.\d{3})*,\d{2}", raw)
    dates = re.findall(r"\b\d{2}/\d{2}/20\d{2}\b", raw)

    primary_code = None
    primary_type = None
    if boletos:
        primary_code = boletos[0]
        primary_type = "boleto"
    elif pix_clean:
        primary_code = pix_clean[0]
        primary_type = "pix_copia_e_cola"

    return {
        "primaryCode": primary_code,
        "primaryType": primary_type,
        "boletos": boletos[:4],
        "pixCodes": pix_clean[:4],
        "values": values[:6],
        "dates": dates[:6],
    }


def main():
    t0 = time.perf_counter()
    try:
        converter = indra_ocr.load(math=False, threads=4, dpi=180.0, mode="auto")
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"Falha ao carregar Indra OCR: {exc}"}), flush=True)
        sys.exit(1)

    load_ms = int((time.perf_counter() - t0) * 1000)
    print(json.dumps({"ready": True, "engine": "indra-ocr", "version": getattr(indra_ocr, "__version__", "1.2"), "loadMs": load_ms}), flush=True)

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        tmp_path = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            op = req.get("op", "")

            if op == "ping":
                print(json.dumps({"id": req_id, "ok": True, "engine": "indra-ocr"}), flush=True)
                continue

            if op in ("ocr_file", "ocr_base64"):
                t_start = time.perf_counter()
                max_pages = max(1, min(25, int(req.get("max_pages", 6) or 6)))

                if op == "ocr_base64":
                    b64 = req.get("image_b64", "")
                    ext = req.get("ext", ".png") or ".png"
                    if not ext.startswith("."):
                        ext = "." + ext
                    if not b64:
                        print(json.dumps({"id": req_id, "ok": False, "error": "Imagem base64 vazia."}), flush=True)
                        continue
                    raw_bytes = base64.b64decode(b64)
                    crop = req.get("crop")
                    if isinstance(crop, dict):
                        try:
                            from PIL import Image
                            import io as _io
                            im = Image.open(_io.BytesIO(raw_bytes))
                            w, h = im.size
                            l_pct = max(0.0, min(0.85, float(crop.get("left", 0.0) or 0.0)))
                            t_pct = max(0.0, min(0.85, float(crop.get("top", 0.0) or 0.0)))
                            r_pct = max(l_pct + 0.15, min(1.0, float(crop.get("right", 1.0) or 1.0)))
                            b_pct = max(t_pct + 0.15, min(1.0, float(crop.get("bottom", 1.0) or 1.0)))
                            cropped = im.crop((int(w * l_pct), int(h * t_pct), int(w * r_pct), int(h * b_pct)))
                            out_buf = _io.BytesIO()
                            cropped.save(out_buf, format="PNG")
                            raw_bytes = out_buf.getvalue()
                            ext = ".png"
                        except Exception:
                            pass
                    fd, tmp_path = tempfile.mkstemp(prefix="tattoo_indra_", suffix=ext)
                    with os.fdopen(fd, "wb") as f:
                        f.write(raw_bytes)
                    target_path = tmp_path
                else:
                    target_path = str(req.get("path", "")).strip()
                    if not target_path or not os.path.isfile(target_path):
                        print(json.dumps({"id": req_id, "ok": False, "error": f"Arquivo não encontrado: {target_path}"}), flush=True)
                        continue

                md_parts = []
                txt_parts = []
                page_count = 0
                sources = []
                for idx, page in converter.convert(target_path, max_pages=max_pages):
                    page_count += 1
                    sources.append(getattr(page, "source", "ocr"))
                    p_txt = (page.text or "").strip()
                    p_md = (page.markdown or p_txt).strip()
                    if p_txt:
                        txt_parts.append(p_txt)
                    if p_md:
                        md_parts.append(p_md)

                full_text = "\n\n".join(txt_parts).strip()
                full_md = "\n\n".join(md_parts).strip()
                entities = extract_payment_entities(full_text)
                ms = int((time.perf_counter() - t_start) * 1000)

                print(
                    json.dumps({
                        "id": req_id,
                        "ok": True,
                        "engine": "indra-ocr",
                        "pages": page_count,
                        "sources": sources,
                        "latencyMs": ms,
                        "text": full_text[:18000],
                        "markdown": full_md[:18000],
                        "entities": entities,
                    }),
                    flush=True,
                )
                continue

            print(json.dumps({"id": req_id, "ok": False, "error": f"Operação desconhecida: {op}"}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}), flush=True)
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except Exception:
                    pass


if __name__ == "__main__":
    main()
