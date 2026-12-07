import base64
import io
import json
import os
import sys
import time
import wave

import numpy as np
import torch
from pocket_tts import TTSModel


def pcm16_to_wav_bytes(pcm_i16: np.ndarray, sample_rate: int) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_i16.tobytes())
    return buf.getvalue()


def main():
    torch.set_num_threads(max(2, min(4, os.cpu_count() or 2)))
    default_lang = sys.argv[1] if len(sys.argv) > 1 else "portuguese"
    default_voice = sys.argv[2] if len(sys.argv) > 2 else "rafael"

    t0 = time.perf_counter()
    try:
        model = TTSModel.load_model(language=default_lang)
        sample_rate = int(getattr(model, "sample_rate", 24000) or 24000)
        voice_cache = {}
        voice_cache[default_voice] = model.get_state_for_audio_prompt(default_voice)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"Falha ao carregar Pocket TTS ({default_lang}): {exc}"}), flush=True)
        sys.exit(1)

    load_ms = int((time.perf_counter() - t0) * 1000)
    print(
        json.dumps({
            "ready": True,
            "engine": "pocket-tts",
            "language": default_lang,
            "defaultVoice": default_voice,
            "sampleRate": sample_rate,
            "loadMs": load_ms,
        }),
        flush=True,
    )

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            op = req.get("op", "")

            if op == "ping":
                print(json.dumps({"id": req_id, "ok": True, "sampleRate": sample_rate, "voice": default_voice}), flush=True)
                continue

            if op == "speak":
                t_start = time.perf_counter()
                text = str(req.get("text", "")).strip()
                if not text:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Texto vazio."}), flush=True)
                    continue
                voice = str(req.get("voice", default_voice) or default_voice).strip()
                fmt = str(req.get("format", "pcm24k") or "pcm24k").lower()

                if voice not in voice_cache:
                    voice_cache[voice] = model.get_state_for_audio_prompt(voice)
                state = voice_cache[voice]

                with torch.no_grad():
                    wav_tensor = model.generate_audio(state, text[:600])

                arr = wav_tensor.detach().cpu().float().numpy().reshape(-1)
                arr = np.clip(arr, -1.0, 1.0)
                pcm_i16 = (arr * 32767.0).astype(np.int16)
                duration_sec = round(len(pcm_i16) / float(sample_rate), 2)
                ms = int((time.perf_counter() - t_start) * 1000)

                if fmt == "wav":
                    b64 = base64.b64encode(pcm16_to_wav_bytes(pcm_i16, sample_rate)).decode("ascii")
                    mime = "audio/wav"
                else:
                    b64 = base64.b64encode(pcm_i16.tobytes()).decode("ascii")
                    mime = f"audio/pcm;rate={sample_rate}"

                print(
                    json.dumps({
                        "id": req_id,
                        "ok": True,
                        "engine": "pocket-tts",
                        "voice": voice,
                        "sampleRate": sample_rate,
                        "mimeType": mime,
                        "durationSec": duration_sec,
                        "latencyMs": ms,
                        "audioBase64": b64,
                    }),
                    flush=True,
                )
                continue

            print(json.dumps({"id": req_id, "ok": False, "error": f"Operação desconhecida: {op}"}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}), flush=True)


if __name__ == "__main__":
    main()
