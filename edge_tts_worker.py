import asyncio
import base64
import json
import sys
import time

import edge_tts

DEFAULT_VOICE = "pt-BR-AntonioNeural"
DEFAULT_RATE = "+6%"


async def synthesize_mp3_b64(text: str, voice: str = DEFAULT_VOICE, rate: str = DEFAULT_RATE) -> bytes:
    comm = edge_tts.Communicate(text=text, voice=voice or DEFAULT_VOICE, rate=rate or DEFAULT_RATE)
    chunks = []
    async for msg in comm.stream():
        if msg.get("type") == "audio" and msg.get("data"):
            chunks.append(msg["data"])
    return b"".join(chunks)


def main():
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    print(
        json.dumps({
            "ready": True,
            "engine": "edge-neural-tts",
            "defaultVoice": DEFAULT_VOICE,
            "defaultRate": DEFAULT_RATE,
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
                print(json.dumps({"id": req_id, "ok": True, "engine": "edge-neural-tts", "voice": DEFAULT_VOICE}), flush=True)
                continue

            if op == "speak":
                text = str(req.get("text", "")).strip()
                if not text:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Texto vazio."}), flush=True)
                    continue
                voice = str(req.get("voice", DEFAULT_VOICE) or DEFAULT_VOICE).strip()
                rate = str(req.get("rate", DEFAULT_RATE) or DEFAULT_RATE).strip()
                t0 = time.perf_counter()
                audio_bytes = loop.run_until_complete(synthesize_mp3_b64(text[:1200], voice=voice, rate=rate))
                ms = int((time.perf_counter() - t0) * 1000)
                if not audio_bytes:
                    print(json.dumps({"id": req_id, "ok": False, "error": "Nenhum áudio retornado pelo Edge Neural TTS."}), flush=True)
                    continue
                print(
                    json.dumps({
                        "id": req_id,
                        "ok": True,
                        "engine": "edge-neural-tts",
                        "voice": voice,
                        "mimeType": "audio/mpeg",
                        "bytes": len(audio_bytes),
                        "latencyMs": ms,
                        "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
                    }),
                    flush=True,
                )
                continue

            print(json.dumps({"id": req_id, "ok": False, "error": f"Operação desconhecida: {op}"}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}), flush=True)


if __name__ == "__main__":
    main()
