import base64
import json
import math
import os
import sys
import time
import numpy as np
import sherpa_onnx


def bandpass_speech(samples: np.ndarray, sample_rate: int = 16000) -> np.ndarray:
    """Apply a clean zero-phase FFT bandpass (110Hz-3800Hz) so speaker bass/hiss does not distort biometrics."""
    n = len(samples)
    if n < 256:
        return samples
    freqs = np.fft.rfftfreq(n, d=1.0 / float(sample_rate))
    spec = np.fft.rfft(samples)
    mask = (freqs >= 110.0) & (freqs <= 3800.0)
    spec = spec * mask
    out = np.fft.irfft(spec, n=n)
    return out.astype(np.float32, copy=False)


def trim_silence(samples: np.ndarray, sample_rate: int = 16000) -> np.ndarray:
    """Keep active speech frames (20ms) so silence/background does not dilute speaker embeddings."""
    frame_len = max(160, int(sample_rate * 0.02))
    n_frames = len(samples) // frame_len
    if n_frames <= 0:
        return samples
    frames = samples[: n_frames * frame_len].reshape(n_frames, frame_len)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    peak_rms = float(np.max(rms)) if len(rms) > 0 else 0.0
    if peak_rms < 0.004:
        return np.array([], dtype=np.float32)
    thr = max(0.005, peak_rms * 0.16)
    active = frames[rms >= thr]
    if len(active) == 0:
        return np.array([], dtype=np.float32)
    return active.reshape(-1).astype(np.float32, copy=False)


def main():
    model_path = sys.argv[1] if len(sys.argv) > 1 else ""
    if not model_path or not os.path.exists(model_path):
        print(json.dumps({"ok": False, "error": f"Modelo ONNX não encontrado: {model_path}"}), flush=True)
        sys.exit(1)

    t0 = time.perf_counter()
    cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
        model=model_path,
        num_threads=2,
        debug=False,
        provider="cpu",
    )
    if not cfg.validate():
        print(json.dumps({"ok": False, "error": "Configuração inválida do sherpa-onnx SpeakerEmbeddingExtractor."}), flush=True)
        sys.exit(1)

    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
    dim = int(extractor.dim)
    load_ms = int((time.perf_counter() - t0) * 1000)
    print(json.dumps({"ready": True, "dim": dim, "loadMs": load_ms, "model": os.path.basename(model_path)}), flush=True)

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
                print(json.dumps({"id": req_id, "ok": True, "dim": dim}), flush=True)
                continue

            if op == "extract":
                t_start = time.perf_counter()
                pcm_b64 = req.get("pcm_b64", "")
                sr = int(req.get("sample_rate", 16000) or 16000)
                if not pcm_b64:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Áudio vazio."}), flush=True)
                    continue

                raw_bytes = base64.b64decode(pcm_b64)
                if len(raw_bytes) < 3200:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Áudio curto demais."}), flush=True)
                    continue

                pcm_i16 = np.frombuffer(raw_bytes, dtype=np.int16)
                samples = pcm_i16.astype(np.float32) / 32768.0
                samples = bandpass_speech(samples, sr)
                active = trim_silence(samples, sr)
                active_sec = len(active) / float(sr)

                if active_sec < 0.34:
                    print(
                        json.dumps({
                            "id": req_id,
                            "ok": False,
                            "tooQuiet": True,
                            "activeSeconds": round(active_sec, 2),
                            "error": "Pouca voz ativa detectada — fale um pouco mais perto ou por mais tempo.",
                        }),
                        flush=True,
                    )
                    continue

                # Peak-normalize active speech so distance/volume changes don't hurt biometrics
                max_abs = float(np.max(np.abs(active)))
                if max_abs > 1e-4:
                    active = (active / max_abs) * 0.85

                stream = extractor.create_stream()
                stream.accept_waveform(sample_rate=sr, waveform=active)
                stream.input_finished()

                if not extractor.is_ready(stream):
                    print(json.dumps({"id": req_id, "ok": False, "error": "Amostra insuficiente para gerar assinatura vocal."}), flush=True)
                    continue

                emb = np.array(extractor.compute(stream), dtype=np.float32)
                norm = float(np.linalg.norm(emb))
                if not math.isfinite(norm) or norm < 1e-8:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Assinatura vocal inválida."}), flush=True)
                    continue
                emb = emb / norm

                ms = int((time.perf_counter() - t_start) * 1000)
                print(
                    json.dumps({
                        "id": req_id,
                        "ok": True,
                        "dim": len(emb),
                        "activeSeconds": round(active_sec, 2),
                        "latencyMs": ms,
                        "embedding": [round(float(x), 6) for x in emb.tolist()],
                    }),
                    flush=True,
                )
                continue

            print(json.dumps({"id": req_id, "ok": False, "error": f"Operação desconhecida: {op}"}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}), flush=True)


if __name__ == "__main__":
    main()
