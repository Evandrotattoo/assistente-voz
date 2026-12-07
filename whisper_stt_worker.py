#!/usr/bin/env python3
"""
Persistent Local Offline STT Worker (faster-whisper int8 CPU) for Tattoo Offline Mode.
Accepts raw 16kHz Int16 PCM base64 via JSON-lines on stdin and returns PT-BR transcripts
in ~300-600ms without writing temp files and with zero cloud/internet dependency.
"""
import base64
import json
import os
import sys
import time
import numpy as np


def main():
    model_name = sys.argv[1] if len(sys.argv) > 1 else "base"
    default_lang = sys.argv[2] if len(sys.argv) > 2 else "pt"

    try:
        from faster_whisper import WhisperModel
    except Exception as exc:
        print(json.dumps({"ready": False, "error": f"faster-whisper indisponivel: {exc}"}), flush=True)
        sys.exit(1)

    t0 = time.perf_counter()
    threads = max(1, min(8, (os.cpu_count() or 4) // 2))
    try:
        model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
    except Exception as exc:
        print(json.dumps({"ready": False, "error": f"Falha ao carregar Whisper ({model_name}): {exc}"}), flush=True)
        sys.exit(1)

    load_ms = int((time.perf_counter() - t0) * 1000)
    print(json.dumps({"ready": True, "model": model_name, "language": default_lang, "loadMs": load_ms}), flush=True)

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            op = req.get("op", "")

            if op == "ping":
                print(json.dumps({"id": req_id, "ok": True, "model": model_name}), flush=True)
                continue

            if op == "transcribe":
                ts = time.perf_counter()
                pcm_b64 = str(req.get("pcm_b64", "") or "").strip()
                if not pcm_b64:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Audio vazio."}), flush=True)
                    continue
                lang = str(req.get("language", default_lang) or default_lang).strip() or None

                raw_bytes = base64.b64decode(pcm_b64)
                if len(raw_bytes) < 640:
                    print(json.dumps({"id": req_id, "ok": True, "text": "", "tooShort": True}), flush=True)
                    continue

                audio = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0
                if len(audio) < 3200:
                    # Pad tiny utterances with brief silence for Whisper stability
                    audio = np.pad(audio, (0, 3200 - len(audio)))

                rms = float(np.sqrt(np.mean(audio * audio))) if len(audio) else 0.0
                if rms < 0.003:
                    print(json.dumps({"id": req_id, "ok": True, "text": "", "tooQuiet": True}), flush=True)
                    continue

                segments, info = model.transcribe(
                    audio,
                    language=lang,
                    beam_size=1,
                    vad_filter=True,
                    vad_parameters={"min_silence_duration_ms": 300},
                    condition_on_previous_text=False,
                )
                text = " ".join((s.text or "").strip() for s in segments).strip()
                ms = int((time.perf_counter() - ts) * 1000)

                print(
                    json.dumps({
                        "id": req_id,
                        "ok": True,
                        "engine": "faster-whisper",
                        "model": model_name,
                        "language": getattr(info, "language", lang or "pt"),
                        "text": text,
                        "latencyMs": ms,
                    }, ensure_ascii=False),
                    flush=True,
                )
                continue

            print(json.dumps({"id": req_id, "ok": False, "error": f"Operacao desconhecida: {op}"}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}), flush=True)


if __name__ == "__main__":
    main()
