#!/usr/bin/env python3
"""
Persistent Local Offline Parakeet TDT 0.6B v3 (INT8 ONNX) STT Worker for Tattoo.
Reuses Handy's NVIDIA Parakeet TDT 0.6B v3 INT8 ONNX model (0 MB extra disk!)
with pure onnxruntime + numpy. Transcribes PT-BR with native punctuation & accents
in ~200-300ms on CPU, and runs on-demand (auto-unloaded after idle timeout = 0 MB RAM).
"""
import base64
import json
import os
import sys
import time
import wave
import numpy as np


def find_parakeet_dir(arg_dir: str = "") -> str:
    candidates = []
    if arg_dir:
        candidates.append(arg_dir)
    env_dir = os.environ.get("TATTOO_PARAKEET_DIR", "").strip()
    if env_dir:
        candidates.append(env_dir)
    here = os.path.dirname(os.path.abspath(__file__))
    candidates.append(os.path.join(here, "models", "parakeet-tdt-0.6b-v3-int8"))
    home = os.path.expanduser("~")
    candidates.append(os.path.join(home, "Desktop", "Handy", "Data", "models", "parakeet-tdt-0.6b-v3-int8"))
    candidates.append(os.path.join(home, "AppData", "Roaming", "com.pais.handy", "models", "parakeet-tdt-0.6b-v3-int8"))

    required = ("nemo128.onnx", "encoder-model.int8.onnx", "decoder_joint-model.int8.onnx", "vocab.txt")
    for cand in candidates:
        if cand and os.path.isdir(cand) and all(os.path.isfile(os.path.join(cand, f)) for f in required):
            return cand
    return ""


def load_vocab(vocab_path: str):
    tokens = {}
    blank_idx = 8192
    with open(vocab_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\r\n")
            if not line:
                continue
            parts = line.rsplit(" ", 1)
            if len(parts) != 2:
                continue
            tok, idx_str = parts
            idx = int(idx_str)
            tokens[idx] = tok
            if tok == "<blk>":
                blank_idx = idx
    return tokens, blank_idx


def decode_tokens(token_ids, vocab) -> str:
    pieces = []
    for tid in token_ids:
        tok = vocab.get(tid, "")
        if not tok or (tok.startswith("<") and tok.endswith(">")):
            continue
        pieces.append(tok)
    text = "".join(pieces).replace("\u2581", " ").strip()
    while "  " in text:
        text = text.replace("  ", " ")
    return text


def trim_silence(audio: np.ndarray, sample_rate: int = 16000, threshold: float = 0.008, pad_ms: int = 180) -> np.ndarray:
    if len(audio) < sample_rate // 4:
        return audio
    frame = 320  # 20ms
    n_frames = len(audio) // frame
    if n_frames <= 2:
        return audio
    frames = audio[: n_frames * frame].reshape(n_frames, frame)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    voiced = np.where(rms >= threshold)[0]
    if len(voiced) == 0:
        return audio
    pad_frames = max(1, pad_ms // 20)
    start = max(0, int(voiced[0]) - pad_frames) * frame
    end = min(len(audio), (int(voiced[-1]) + pad_frames + 1) * frame)
    return audio[start:end]


class ParakeetTDT:
    def __init__(self, model_dir: str):
        import onnxruntime as ort

        self.model_dir = model_dir
        self.vocab, self.blank_idx = load_vocab(os.path.join(model_dir, "vocab.txt"))
        self.vocab_size = self.blank_idx + 1  # 8193

        threads = max(2, min(8, (os.cpu_count() or 4) // 2))
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

        providers = ["CPUExecutionProvider"]
        self.preproc = ort.InferenceSession(os.path.join(model_dir, "nemo128.onnx"), sess_options=opts, providers=providers)
        self.encoder = ort.InferenceSession(os.path.join(model_dir, "encoder-model.int8.onnx"), sess_options=opts, providers=providers)
        self.decoder = ort.InferenceSession(os.path.join(model_dir, "decoder_joint-model.int8.onnx"), sess_options=opts, providers=providers)

    def transcribe(self, audio_f32: np.ndarray) -> str:
        if audio_f32.ndim != 1:
            audio_f32 = audio_f32.reshape(-1)
        if len(audio_f32) < 1600:
            return ""
        audio_f32 = trim_silence(audio_f32)
        if len(audio_f32) < 3200:
            audio_f32 = np.pad(audio_f32, (0, 3200 - len(audio_f32)))

        wav = audio_f32.astype(np.float32)[None, :]
        wav_len = np.array([wav.shape[1]], dtype=np.int64)

        feats, feats_len = self.preproc.run(None, {"waveforms": wav, "waveforms_lens": wav_len})
        enc_out, enc_len = self.encoder.run(None, {"audio_signal": feats, "length": feats_len})

        # enc_out: [1, 1024, T_enc]
        T_enc = int(enc_len[0])
        if T_enc <= 0:
            return ""

        state1 = np.zeros((2, 1, 640), dtype=np.float32)
        state2 = np.zeros((2, 1, 640), dtype=np.float32)
        target = np.array([[self.blank_idx]], dtype=np.int32)
        target_len = np.array([1], dtype=np.int32)

        emitted = []
        t = 0
        sym_on_frame = 0
        max_sym_per_frame = 10

        while t < T_enc:
            enc_step = enc_out[:, :, t : t + 1]
            out, _, next_s1, next_s2 = self.decoder.run(
                None,
                {
                    "encoder_outputs": enc_step,
                    "targets": target,
                    "target_length": target_len,
                    "input_states_1": state1,
                    "input_states_2": state2,
                },
            )
            logits = out[0, 0, 0]
            tok = int(np.argmax(logits[: self.vocab_size]))
            dur = int(np.argmax(logits[self.vocab_size :])) if logits.shape[0] > self.vocab_size else 1

            if tok != self.blank_idx:
                emitted.append(tok)
                target[0, 0] = tok
                state1, state2 = next_s1, next_s2
                sym_on_frame += 1
                if dur > 0:
                    t += dur
                    sym_on_frame = 0
                elif sym_on_frame >= max_sym_per_frame:
                    t += 1
                    sym_on_frame = 0
            else:
                t += max(1, dur)
                sym_on_frame = 0

        return decode_tokens(emitted, self.vocab)


def load_wav_16k(wav_path: str) -> np.ndarray:
    with wave.open(wav_path, "rb") as wf:
        ch = wf.getnchannels()
        sr = wf.getframerate()
        sw = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())
    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported sample width: {sw}")
    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1)
    if sr != 16000 and len(data) > 0:
        x_old = np.linspace(0.0, 1.0, len(data), endpoint=False)
        n_new = int(round(len(data) * 16000.0 / sr))
        x_new = np.linspace(0.0, 1.0, n_new, endpoint=False)
        data = np.interp(x_new, x_old, data).astype(np.float32)
    return data


def main():
    arg_dir = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] != "--test-wav" else ""
    if "--test-wav" in sys.argv:
        idx = sys.argv.index("--test-wav")
        wav_path = sys.argv[idx + 1]
        model_dir = find_parakeet_dir(arg_dir)
        if not model_dir:
            print(json.dumps({"ok": False, "error": "Modelo Parakeet TDT v3 nao encontrado."}))
            sys.exit(1)
        t0 = time.perf_counter()
        engine = ParakeetTDT(model_dir)
        load_ms = int((time.perf_counter() - t0) * 1000)
        audio = load_wav_16k(wav_path)
        ts = time.perf_counter()
        text = engine.transcribe(audio)
        ms = int((time.perf_counter() - ts) * 1000)
        print(json.dumps({"ok": True, "engine": "parakeet-tdt-0.6b-v3", "loadMs": load_ms, "latencyMs": ms, "text": text}, ensure_ascii=False))
        return

    model_dir = find_parakeet_dir(arg_dir)
    if not model_dir:
        print(json.dumps({"ready": False, "error": "Modelo Parakeet TDT 0.6B v3 INT8 nao encontrado."}), flush=True)
        sys.exit(1)

    t0 = time.perf_counter()
    try:
        engine = ParakeetTDT(model_dir)
    except Exception as exc:
        print(json.dumps({"ready": False, "error": f"Falha ao carregar Parakeet TDT v3: {exc}"}), flush=True)
        sys.exit(1)

    load_ms = int((time.perf_counter() - t0) * 1000)
    print(
        json.dumps({"ready": True, "engine": "parakeet-tdt-0.6b-v3", "model": "parakeet-tdt-0.6b-v3-int8", "modelDir": model_dir, "loadMs": load_ms}, ensure_ascii=False),
        flush=True,
    )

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
                print(json.dumps({"id": req_id, "ok": True, "engine": "parakeet-tdt-0.6b-v3", "model": "parakeet-tdt-0.6b-v3-int8"}), flush=True)
                continue

            if op == "transcribe":
                ts = time.perf_counter()
                pcm_b64 = str(req.get("pcm_b64", "") or "").strip()
                if not pcm_b64:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Audio vazio."}), flush=True)
                    continue
                raw_bytes = base64.b64decode(pcm_b64)
                if len(raw_bytes) < 640:
                    print(json.dumps({"id": req_id, "ok": True, "text": "", "tooShort": True}), flush=True)
                    continue
                audio = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0
                rms = float(np.sqrt(np.mean(audio * audio))) if len(audio) else 0.0
                if rms < 0.004:
                    print(json.dumps({"id": req_id, "ok": True, "text": "", "tooQuiet": True}), flush=True)
                    continue
                text = engine.transcribe(audio)
                ms = int((time.perf_counter() - ts) * 1000)
                print(
                    json.dumps(
                        {
                            "id": req_id,
                            "ok": True,
                            "engine": "parakeet-tdt-0.6b-v3",
                            "model": "parakeet-tdt-0.6b-v3-int8",
                            "language": "pt",
                            "text": text,
                            "latencyMs": ms,
                        },
                        ensure_ascii=False,
                    ),
                    flush=True,
                )
                continue

            print(json.dumps({"id": req_id, "ok": False, "error": f"Operacao desconhecida: {op}"}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}), flush=True)


if __name__ == "__main__":
    main()
