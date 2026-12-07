#!/usr/bin/env python3
"""
Media Pro Worker — Unified local media engine for Tattoo Assistant & Mark-LVII.
Integrates FFmpeg, ImageMagick, yt-dlp, and faster-whisper (100% local/offline CPU).
Reads a single JSON payload from stdin or --json-file and prints JSON result to stdout.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

FFMPEG_CANDIDATES = [
    os.environ.get("MEDIA_PRO_FFMPEG", ""),
    str(BASE_DIR / "tools" / "ffmpeg" / "ffmpeg.exe"),
    r"E:\projetos_e_apps\apps-pro\2TStudio (Portatil)\ffmpeg.exe",
    r"E:\projetos_e_apps\apps-pro\2TStudio (Portatil)\_internal\ffmpeg.exe",
    shutil.which("ffmpeg") or "",
]

MAGICK_CANDIDATES = [
    os.environ.get("MEDIA_PRO_MAGICK", ""),
    str(BASE_DIR / "tools" / "imagemagick" / "magick.exe"),
    shutil.which("magick") or "",
]

DEFAULT_OUT_DIR = Path.home() / "Desktop" / "MediaPro_Saida"


def resolve_bin(candidates):
    for c in candidates:
        if c and os.path.isfile(c):
            return os.path.abspath(c)
    return None


def hidden_startupinfo():
    if os.name == "nt":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = subprocess.SW_HIDE
        return si
    return None


def run_cmd(cmd, timeout=300):
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        startupinfo=hidden_startupinfo(),
    )
    return proc.returncode, (proc.stdout or "").strip(), (proc.stderr or "").strip()


def ensure_out_path(output_path, src_path, suffix, ext):
    if output_path:
        p = Path(os.path.abspath(str(output_path)))
        p.parent.mkdir(parents=True, exist_ok=True)
        return str(p)
    DEFAULT_OUT_DIR.mkdir(parents=True, exist_ok=True)
    stem = Path(src_path).stem if src_path else f"media_{int(time.time())}"
    ext_clean = ext.lstrip(".")
    return str(DEFAULT_OUT_DIR / f"{stem}_{suffix}_{int(time.time())}.{ext_clean}")


def fmt_srt_time(seconds):
    s = max(0.0, float(seconds))
    hrs = int(s // 3600)
    mins = int((s % 3600) // 60)
    secs = int(s % 60)
    ms = int(round((s - int(s)) * 1000))
    if ms >= 1000:
        ms = 999
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def op_status(_args):
    ffmpeg = resolve_bin(FFMPEG_CANDIDATES)
    magick = resolve_bin(MAGICK_CANDIDATES)
    ytdlp_ok = False
    ytdlp_ver = None
    try:
        import yt_dlp
        ytdlp_ok = True
        ytdlp_ver = getattr(yt_dlp.version, "__version__", "installed")
    except Exception:
        pass
    whisper_ok = False
    whisper_ver = None
    try:
        import faster_whisper
        whisper_ok = True
        whisper_ver = getattr(faster_whisper, "__version__", "installed")
    except Exception:
        pass
    markitdown_ok = False
    markitdown_ver = None
    try:
        import importlib.metadata
        import markitdown  # noqa: F401
        markitdown_ok = True
        markitdown_ver = importlib.metadata.version("markitdown")
    except Exception:
        pass

    return {
        "ok": True,
        "ffmpeg": {"ready": bool(ffmpeg), "path": ffmpeg},
        "imagemagick": {"ready": bool(magick), "path": magick},
        "yt_dlp": {"ready": ytdlp_ok, "version": ytdlp_ver},
        "faster_whisper": {"ready": whisper_ok, "version": whisper_ver},
        "markitdown": {"ready": markitdown_ok, "version": markitdown_ver},
        "defaultOutputDir": str(DEFAULT_OUT_DIR),
    }


def op_ffmpeg_process(args):
    ffmpeg = resolve_bin(FFMPEG_CANDIDATES)
    if not ffmpeg:
        return {"ok": False, "error": "FFmpeg não encontrado."}

    input_path = os.path.abspath(str(args.get("inputPath", "")).strip())
    if not input_path or not os.path.isfile(input_path):
        return {"ok": False, "error": f"Arquivo de entrada não encontrado: {input_path}"}

    mode = str(args.get("mode", "convert")).lower().strip()
    fmt = str(args.get("format", "mp4")).lower().strip().lstrip(".")
    start = args.get("start")
    end = args.get("end")
    duration = args.get("duration")
    audio_path = str(args.get("audioPath", "") or "").strip()
    subtitle_path = str(args.get("subtitlePath", "") or "").strip()

    if mode == "extract_audio":
        ext = fmt if fmt in ("mp3", "wav", "aac", "ogg", "m4a", "flac") else "mp3"
        out_path = ensure_out_path(args.get("outputPath"), input_path, "audio", ext)
        cmd = [ffmpeg, "-y", "-i", input_path, "-vn"]
        if ext == "mp3":
            cmd += ["-c:a", "libmp3lame", "-b:a", "192k"]
        elif ext == "wav":
            cmd += ["-c:a", "pcm_s16le", "-ar", "44100"]
        else:
            cmd += ["-c:a", "aac", "-b:a", "192k"]
        cmd.append(out_path)
    elif mode == "whatsapp":
        out_path = ensure_out_path(args.get("outputPath"), input_path, "whatsapp", "mp4")
        cmd = [
            ffmpeg, "-y", "-i", input_path,
            "-vf", "scale='min(1280,iw)':-2",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart", out_path,
        ]
    elif mode == "vertical_9_16":
        out_path = ensure_out_path(args.get("outputPath"), input_path, "reels_9x16", "mp4")
        cmd = [ffmpeg, "-y"]
        if start is not None and str(start) != "":
            cmd += ["-ss", str(start)]
        cmd += ["-i", input_path]
        if end is not None and str(end) != "":
            cmd += ["-to", str(end)]
        elif duration is not None and str(duration) != "":
            cmd += ["-t", str(duration)]
        vf = "crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=1080:1920:flags=lanczos"
        cmd += ["-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out_path]
    elif mode == "trim":
        out_path = ensure_out_path(args.get("outputPath"), input_path, "corte", fmt or Path(input_path).suffix.lstrip(".") or "mp4")
        cmd = [ffmpeg, "-y"]
        if start is not None and str(start) != "":
            cmd += ["-ss", str(start)]
        cmd += ["-i", input_path]
        if end is not None and str(end) != "":
            cmd += ["-to", str(end)]
        elif duration is not None and str(duration) != "":
            cmd += ["-t", str(duration)]
        cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out_path]
    elif mode == "replace_audio":
        if not audio_path or not os.path.isfile(audio_path):
            return {"ok": False, "error": "audioPath inválido para replace_audio."}
        out_path = ensure_out_path(args.get("outputPath"), input_path, "dublado", "mp4")
        cmd = [
            ffmpeg, "-y", "-i", input_path, "-i", os.path.abspath(audio_path),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
            "-movflags", "+faststart", out_path,
        ]
    elif mode == "burn_subtitles":
        if not subtitle_path or not os.path.isfile(subtitle_path):
            return {"ok": False, "error": "subtitlePath (.srt) inválido para burn_subtitles."}
        out_path = ensure_out_path(args.get("outputPath"), input_path, "legendado", "mp4")
        srt_esc = os.path.abspath(subtitle_path).replace("\\", "/").replace(":", r"\:")
        vf = f"subtitles='{srt_esc}':force_style='FontName=Arial,FontSize=22,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2'"
        cmd = [
            ffmpeg, "-y", "-i", input_path,
            "-vf", vf,
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out_path,
        ]
    else:
        # General convert
        out_path = ensure_out_path(args.get("outputPath"), input_path, "convertido", fmt or "mp4")
        cmd = [ffmpeg, "-y"]
        if start is not None and str(start) != "":
            cmd += ["-ss", str(start)]
        cmd += ["-i", input_path]
        if duration is not None and str(duration) != "":
            cmd += ["-t", str(duration)]
        if fmt in ("mp3", "wav"):
            cmd += ["-vn"]
            if fmt == "mp3":
                cmd += ["-c:a", "libmp3lame", "-b:a", "192k"]
        else:
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]
        cmd.append(out_path)

    code, _out, err = run_cmd(cmd, timeout=600)
    if code != 0 or not os.path.isfile(out_path):
        return {"ok": False, "error": f"FFmpeg erro ({code}): {err[-400:]}"}

    return {
        "ok": True,
        "mode": mode,
        "outputPath": out_path,
        "sizeBytes": os.path.getsize(out_path),
        "message": f"FFmpeg ({mode}) concluído em {out_path}",
    }


def op_magick_image(args):
    magick = resolve_bin(MAGICK_CANDIDATES)
    if not magick:
        return {"ok": False, "error": "ImageMagick (magick.exe) não encontrado."}

    mode = str(args.get("mode", "convert")).lower().strip()
    input_path = os.path.abspath(str(args.get("inputPath", "")).strip())
    if not input_path or not os.path.exists(input_path):
        return {"ok": False, "error": f"Arquivo ou pasta não encontrado: {input_path}"}

    fmt = str(args.get("format", "png")).lower().strip().lstrip(".")
    dpi = int(args.get("dpi", 300) or 300)
    width = args.get("width")
    height = args.get("height")
    quality = int(args.get("quality", 92) or 92)

    if mode == "tattoo_stencil":
        out_path = ensure_out_path(args.get("outputPath"), input_path, "stencil", fmt or "png")
        contrast = float(args.get("lineStrength", 1.2) or 1.2)
        radius = max(1, min(6, int(round(contrast * 2))))
        cmd = [
            magick, input_path,
            "-colorspace", "Gray",
            "-negate",
            "(", "+clone", "-blur", f"0x{radius}", ")",
            "-compose", "ColorDodge", "-composite",
            "-negate",
            "-level", "15%,88%,0.9",
            "-density", str(dpi),
            out_path,
        ]
        # Note: Sketch-dodge produces crisp pencil/stencil contours without solid black blobs!
        # Let's invert properly so background is pure white and lines are dark black:
        cmd = [
            magick, input_path,
            "-colorspace", "Gray",
            "(", "+clone", "-negate", "-blur", f"0x{radius}", ")",
            "-compose", "ColorDodge", "-composite",
            "-level", "25%,96%,0.75",
            "-density", str(dpi),
            out_path,
        ]
        code, _o, err = run_cmd(cmd, timeout=120)
        if code != 0 or not os.path.isfile(out_path):
            return {"ok": False, "error": f"ImageMagick stencil erro ({code}): {err[-300:]}"}
        return {
            "ok": True,
            "mode": "tattoo_stencil",
            "outputPath": out_path,
            "dpi": dpi,
            "sizeBytes": os.path.getsize(out_path),
            "message": f"Stencil de tatuagem gerado em {out_path} ({dpi} DPI)",
        }

    if mode == "watermark":
        wm_path = os.path.abspath(str(args.get("watermarkPath", "")).strip())
        if not wm_path or not os.path.isfile(wm_path):
            return {"ok": False, "error": f"Logo/marca d'água não encontrada: {wm_path}"}
        gravity = str(args.get("gravity", "SouthEast") or "SouthEast")
        opacity = int(args.get("opacity", 75) or 75)

        if os.path.isdir(input_path):
            out_dir = Path(args.get("outputPath") or (Path(input_path) / "com_marca_dagua"))
            out_dir.mkdir(parents=True, exist_ok=True)
            exts = {".png", ".jpg", ".jpeg", ".webp"}
            files = [p for p in Path(input_path).iterdir() if p.is_file() and p.suffix.lower() in exts]
            processed = []
            for fp in files[:100]:
                dst = str(out_dir / fp.name)
                cmd = [
                    magick, str(fp),
                    "(", wm_path, "-resize", "220x220>", "-alpha", "set", "-channel", "A", "-evaluate", "multiply", f"{max(0.1, min(1.0, opacity/100.0)):.2f}", "+channel", ")",
                    "-gravity", gravity, "-geometry", "+24+24", "-composite",
                    "-quality", str(quality), dst,
                ]
                code, _, _ = run_cmd(cmd, timeout=60)
                if code == 0 and os.path.isfile(dst):
                    processed.append(dst)
            return {
                "ok": len(processed) > 0,
                "mode": "watermark_batch",
                "count": len(processed),
                "outputDir": str(out_dir),
                "files": processed[:20],
                "message": f"Marca d'água aplicada em {len(processed)} imagens em {out_dir}",
            }
        else:
            out_path = ensure_out_path(args.get("outputPath"), input_path, "watermark", fmt or Path(input_path).suffix.lstrip(".") or "png")
            cmd = [
                magick, input_path,
                "(", wm_path, "-resize", "220x220>", "-alpha", "set", "-channel", "A", "-evaluate", "multiply", f"{max(0.1, min(1.0, opacity/100.0)):.2f}", "+channel", ")",
                "-gravity", gravity, "-geometry", "+24+24", "-composite",
                "-quality", str(quality), out_path,
            ]
            code, _, err = run_cmd(cmd, timeout=90)
            if code != 0 or not os.path.isfile(out_path):
                return {"ok": False, "error": f"ImageMagick watermark erro: {err[-300:]}"}
            return {"ok": True, "mode": "watermark", "outputPath": out_path, "message": f"Marca d'água salva em {out_path}"}

    if mode == "remove_bg_white":
        out_path = ensure_out_path(args.get("outputPath"), input_path, "sem_fundo", "png")
        fuzz = int(args.get("fuzz", 12) or 12)
        cmd = [magick, input_path, "-fuzz", f"{fuzz}%", "-transparent", "white", out_path]
    elif mode == "resize":
        out_path = ensure_out_path(args.get("outputPath"), input_path, "redim", fmt or Path(input_path).suffix.lstrip(".") or "png")
        geom = f"{int(width) if width else ''}x{int(height) if height else ''}"
        if geom == "x":
            geom = "1080x1080>"
        cmd = [magick, input_path, "-resize", geom, "-quality", str(quality), out_path]
    elif mode == "enhance":
        out_path = ensure_out_path(args.get("outputPath"), input_path, "melhorada", fmt or Path(input_path).suffix.lstrip(".") or "png")
        cmd = [magick, input_path, "-auto-level", "-modulate", "102,112,100", "-unsharp", "0x1", "-quality", str(quality), out_path]
    else:
        # convert (supports SVG -> high-DPI PNG/PDF/JPG/WebP!)
        out_path = ensure_out_path(args.get("outputPath"), input_path, "conv", fmt or "png")
        cmd = [magick, "-density", str(dpi), input_path]
        if width or height:
            cmd += ["-resize", f"{int(width) if width else ''}x{int(height) if height else ''}"]
        cmd += ["-quality", str(quality), out_path]

    code, _o, err = run_cmd(cmd, timeout=120)
    if code != 0 or not os.path.isfile(out_path):
        return {"ok": False, "error": f"ImageMagick erro ({code}): {err[-300:]}"}
    return {
        "ok": True,
        "mode": mode,
        "outputPath": out_path,
        "sizeBytes": os.path.getsize(out_path),
        "message": f"ImageMagick ({mode}) concluído em {out_path}",
    }


def op_ytdlp_download(args):
    try:
        import yt_dlp
    except Exception as e:
        return {"ok": False, "error": f"yt-dlp não instalado: {e}"}

    url = str(args.get("url", "")).strip()
    if not url:
        return {"ok": False, "error": "URL é obrigatória."}

    audio_only = bool(args.get("audioOnly", False))
    info_only = bool(args.get("infoOnly", False))
    out_dir = Path(args.get("outputDir") or (Path.home() / "Downloads" / "MediaPro_Downloads"))
    out_dir.mkdir(parents=True, exist_ok=True)
    ffmpeg = resolve_bin(FFMPEG_CANDIDATES)

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "outtmpl": str(out_dir / "%(title).80s_%(id)s.%(ext)s"),
    }
    if ffmpeg:
        ydl_opts["ffmpeg_location"] = os.path.dirname(ffmpeg)

    if audio_only:
        audio_fmt = str(args.get("audioFormat", "mp3") or "mp3").lower()
        ydl_opts["format"] = "bestaudio/best"
        ydl_opts["postprocessors"] = [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": audio_fmt,
            "preferredquality": "192",
        }]
    else:
        max_h = int(args.get("maxHeight", 1080) or 1080)
        ydl_opts["format"] = f"bestvideo[height<={max_h}][ext=mp4]+bestaudio[ext=m4a]/best[height<={max_h}][ext=mp4]/best"
        ydl_opts["merge_output_format"] = "mp4"

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=not info_only)
            title = info.get("title", "")
            duration = info.get("duration")
            uploader = info.get("uploader") or info.get("channel") or ""
            if info_only:
                return {
                    "ok": True,
                    "infoOnly": True,
                    "title": title,
                    "uploader": uploader,
                    "durationSec": duration,
                    "description": str(info.get("description") or "")[:400],
                }
            file_path = ydl.prepare_filename(info)
            if audio_only:
                base = os.path.splitext(file_path)[0]
                audio_fmt = str(args.get("audioFormat", "mp3") or "mp3").lower()
                cand = f"{base}.{audio_fmt}"
                if os.path.isfile(cand):
                    file_path = cand
            elif not os.path.isfile(file_path):
                cand = os.path.splitext(file_path)[0] + ".mp4"
                if os.path.isfile(cand):
                    file_path = cand
            return {
                "ok": True,
                "title": title,
                "uploader": uploader,
                "durationSec": duration,
                "outputPath": file_path,
                "audioOnly": audio_only,
                "message": f"Download concluído: {title} -> {file_path}",
            }
    except Exception as e:
        return {"ok": False, "error": f"yt-dlp erro: {e}"}


def op_whisper_transcribe(args):
    try:
        from faster_whisper import WhisperModel
    except Exception as e:
        return {"ok": False, "error": f"faster-whisper não instalado: {e}"}

    input_path = os.path.abspath(str(args.get("inputPath", "")).strip())
    if not input_path or not os.path.isfile(input_path):
        return {"ok": False, "error": f"Arquivo de áudio/vídeo não encontrado: {input_path}"}

    model_name = str(args.get("model", "base") or "base").strip()
    if model_name not in ("tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"):
        model_name = "base"
    language = str(args.get("language", "pt") or "").strip() or None
    save_srt = bool(args.get("saveSrt", True))
    save_txt = bool(args.get("saveTxt", False))
    threads = max(1, min(8, (os.cpu_count() or 4) // 2))

    t0 = time.perf_counter()
    try:
        model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
        segments_iter, info = model.transcribe(
            input_path,
            language=language,
            vad_filter=True,
            beam_size=5,
        )
        segments = []
        full_lines = []
        srt_lines = []
        for idx, seg in enumerate(segments_iter, start=1):
            txt = (seg.text or "").strip()
            if not txt:
                continue
            segments.append({
                "start": round(seg.start, 2),
                "end": round(seg.end, 2),
                "text": txt,
            })
            full_lines.append(txt)
            srt_lines.append(f"{idx}\n{fmt_srt_time(seg.start)} --> {fmt_srt_time(seg.end)}\n{txt}\n")

        full_text = " ".join(full_lines).strip()
        srt_path = None
        txt_path = None
        if save_srt and srt_lines:
            srt_path = args.get("outputSrtPath") or str(Path(input_path).with_suffix(".srt"))
            Path(srt_path).parent.mkdir(parents=True, exist_ok=True)
            with open(srt_path, "w", encoding="utf-8") as f:
                f.write("\n".join(srt_lines))
        if save_txt:
            txt_path = str(Path(input_path).with_suffix(".txt"))
            with open(txt_path, "w", encoding="utf-8") as f:
                f.write(full_text)

        return {
            "ok": True,
            "model": model_name,
            "language": getattr(info, "language", language or "auto"),
            "durationSec": round(float(getattr(info, "duration", 0.0) or 0.0), 2),
            "elapsedSec": round(time.perf_counter() - t0, 2),
            "text": full_text,
            "segmentsCount": len(segments),
            "segments": segments[:60],
            "srtPath": srt_path,
            "txtPath": txt_path,
        }
    except Exception as e:
        return {"ok": False, "error": f"Whisper erro: {e}"}


def op_markitdown(args):
    try:
        from markitdown import MarkItDown
    except Exception as e:
        return {"ok": False, "error": f"MarkItDown não instalado: {e}"}

    source = str(args.get("inputPath") or args.get("url") or args.get("source") or "").strip()
    if not source:
        return {"ok": False, "error": "Informe inputPath (arquivo local) ou url (site http/https)."}

    is_url = source.lower().startswith(("http://", "https://"))
    if not is_url:
        source = os.path.abspath(source)
        if not os.path.isfile(source):
            return {"ok": False, "error": f"Arquivo não encontrado: {source}"}

    max_chars = max(1000, min(80000, int(args.get("maxChars", 24000) or 24000)))
    t0 = time.perf_counter()
    try:
        md = MarkItDown()
        if is_url:
            import requests
            resp = requests.get(
                source,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36"},
                timeout=20,
            )
            resp.raise_for_status()
            result = md.convert_response(resp)
            title = str(getattr(result, "title", None) or "").strip()
        else:
            result = md.convert(source)
            title = str(getattr(result, "title", None) or Path(source).stem).strip()

        text = str(getattr(result, "text_content", "") or "").strip()
        truncated = len(text) > max_chars
        out_text = text[:max_chars]

        saved_path = None
        if args.get("saveToObsidian"):
            vault_dir = Path.home() / "Documents" / "SegundoCerebro" / "05-Pesquisas"
            vault_dir.mkdir(parents=True, exist_ok=True)
            safe_title = "".join(c if c.isalnum() or c in " -_" else "_" for c in (str(args.get("obsidianTitle") or title or "documento").strip()))[:70].strip() or f"doc_{int(time.time())}"
            note_file = vault_dir / f"{safe_title}.md"
            frontmatter = (
                "---\n"
                f"titulo: \"{safe_title}\"\n"
                f"origem: \"{source}\"\n"
                f"data: \"{time.strftime('%Y-%m-%d %H:%M')}\"\n"
                "tags: [markitdown, leitura]\n"
                "---\n\n"
            )
            note_file.write_text(frontmatter + text[:60000], encoding="utf-8")
            saved_path = str(note_file)

        return {
            "ok": True,
            "engine": "markitdown",
            "source": source,
            "isUrl": is_url,
            "title": title,
            "charCount": len(text),
            "truncated": truncated,
            "elapsedSec": round(time.perf_counter() - t0, 2),
            "markdown": out_text,
            "savedToObsidian": saved_path,
        }
    except Exception as e:
        return {"ok": False, "error": f"MarkItDown erro: {e}"}


def op_create_document(args):
    fmt = str(args.get("format", "xlsx") or "xlsx").lower().strip().lstrip(".")
    title = str(args.get("title", "Documento Tattoo") or "Documento Tattoo").strip()
    safe_name = "".join(c if c.isalnum() or c in " -_" else "_" for c in title)[:60].strip() or f"doc_{int(time.time())}"
    out_path = str(args.get("outputPath") or "").strip()
    if out_path:
        p = Path(os.path.abspath(out_path))
        p.parent.mkdir(parents=True, exist_ok=True)
    else:
        DEFAULT_OUT_DIR.mkdir(parents=True, exist_ok=True)
        p = DEFAULT_OUT_DIR / f"{safe_name}_{int(time.time())}.{fmt}"

    try:
        if fmt == "xlsx":
            import openpyxl
            from openpyxl.styles import Font, PatternFill, Alignment
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = str(args.get("sheetName") or title)[:31] or "Dados"
            headers = args.get("headers") or []
            rows = args.get("rows") or []
            if headers:
                ws.append(list(headers))
                fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
                font = Font(bold=True, color="FFFFFF")
                for col_idx in range(1, len(headers) + 1):
                    cell = ws.cell(row=1, column=col_idx)
                    cell.fill = fill
                    cell.font = font
                    cell.alignment = Alignment(horizontal="center")
            for row in rows:
                ws.append(list(row) if isinstance(row, (list, tuple)) else [row])
            for col in ws.columns:
                max_len = max((len(str(c.value or "")) for c in col), default=10)
                ws.column_dimensions[col[0].column_letter].width = min(48, max(12, max_len + 4))
            wb.save(str(p))
            return {
                "ok": True,
                "format": "xlsx",
                "outputPath": str(p),
                "rows": len(rows),
                "message": f"Planilha Excel criada em {p}",
            }

        if fmt == "pptx":
            from pptx import Presentation
            from pptx.util import Inches, Pt
            from pptx.dml.color import RGBColor
            prs = Presentation()
            prs.slide_width = Inches(13.333)
            prs.slide_height = Inches(7.5)
            slides_spec = args.get("slides") or [{"title": title, "bullets": [str(args.get("content") or "")]}]
            bg_rgb = RGBColor(15, 23, 42)
            accent_rgb = RGBColor(56, 189, 248)
            white_rgb = RGBColor(241, 245, 249)
            for idx, s in enumerate(slides_spec):
                layout = prs.slide_layouts[6]  # blank clean modern canvas
                slide = prs.slides.add_slide(layout)
                bg = slide.background.fill
                bg.solid()
                bg.fore_color.rgb = bg_rgb
                tbox = slide.shapes.add_textbox(Inches(0.8), Inches(0.6 if idx > 0 else 2.2), Inches(11.7), Inches(1.2))
                tf = tbox.text_frame
                tf.word_wrap = True
                p0 = tf.paragraphs[0]
                p0.text = str(s.get("title") or title)
                p0.font.size = Pt(36 if idx == 0 else 28)
                p0.font.bold = True
                p0.font.color.rgb = accent_rgb if idx == 0 else white_rgb
                bullets = s.get("bullets") or ([] if not s.get("subtitle") else [s.get("subtitle")])
                if bullets:
                    bbox = slide.shapes.add_textbox(Inches(0.9), Inches(2.0 if idx > 0 else 3.6), Inches(11.5), Inches(4.8))
                    btf = bbox.text_frame
                    btf.word_wrap = True
                    for bi, btxt in enumerate(bullets):
                        bp = btf.paragraphs[0] if bi == 0 else btf.add_paragraph()
                        bp.text = f"• {btxt}" if idx > 0 else str(btxt)
                        bp.font.size = Pt(20)
                        bp.font.color.rgb = white_rgb
                        bp.space_after = Pt(12)
            prs.save(str(p))
            return {
                "ok": True,
                "format": "pptx",
                "outputPath": str(p),
                "slidesCount": len(slides_spec),
                "message": f"Apresentação PowerPoint ({len(slides_spec)} slides) criada em {p}",
            }

        if fmt in ("html", "md"):
            content = str(args.get("content") or "").strip()
            if fmt == "html":
                html_doc = (
                    "<!doctype html><html lang='pt-BR'><head><meta charset='utf-8'>"
                    f"<title>{title}</title>"
                    "<style>body{font-family:Segoe UI,sans-serif;max-width:820px;margin:32px auto;padding:24px;color:#0f172a;line-height:1.6}h1{border-bottom:2px solid #0ea5e9;padding-bottom:8px}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #cbd5e1;padding:8px 12px;text-align:left}th{background:#f1f5f9}</style>"
                    f"</head><body><h1>{title}</h1><div>{content}</div></body></html>"
                )
                p.write_text(html_doc, encoding="utf-8")
            else:
                p.write_text(f"# {title}\n\n{content}\n", encoding="utf-8")
            return {"ok": True, "format": fmt, "outputPath": str(p), "message": f"Documento {fmt.upper()} criado em {p}"}

        return {"ok": False, "error": f"Formato não suportado: {fmt} (use xlsx, pptx, html ou md)."}
    except Exception as e:
        return {"ok": False, "error": f"Erro ao criar documento ({fmt}): {e}"}


def op_youtube_transcript(args):
    try:
        import yt_dlp
    except Exception as e:
        return {"ok": False, "error": f"yt-dlp não instalado: {e}"}

    url = str(args.get("url") or "").strip()
    if not url:
        return {"ok": False, "error": "Informe a URL do vídeo do YouTube."}

    import re
    import tempfile

    max_chars = max(1000, min(60000, int(args.get("maxChars", 24000) or 24000)))
    langs = args.get("languages") or ["pt", "pt-BR", "pt-PT", "en"]
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="yt_sub_") as td:
        ydl_opts = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "writesubtitles": True,
            "writeautomaticsub": True,
            "subtitleslangs": list(langs),
            "subtitlesformat": "vtt",
            "outtmpl": str(Path(td) / "sub.%(ext)s"),
        }
        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(url, download=True)
            title = str(info.get("title") or "Video YouTube").strip()
            channel = str(info.get("uploader") or info.get("channel") or "").strip()
            duration = info.get("duration")

            vtt_files = sorted(Path(td).glob("*.vtt"))
            if not vtt_files:
                return {
                    "ok": False,
                    "title": title,
                    "channel": channel,
                    "error": "Nenhuma legenda encontrada para este vídeo do YouTube.",
                }
            # Prefer Portuguese over English if both downloaded
            chosen = next((f for f in vtt_files if ".pt" in f.name.lower()), vtt_files[0])
            raw_vtt = chosen.read_text(encoding="utf-8", errors="replace")
            lines = []
            seen_last = ""
            for ln in raw_vtt.splitlines():
                s = ln.strip()
                if not s or s.startswith("WEBVTT") or s.startswith("Kind:") or s.startswith("Language:") or "-->" in s:
                    continue
                s = re.sub(r"<[^>]+>", "", s)
                s = re.sub(r"\s+", " ", s).strip()
                if not s or s == seen_last:
                    continue
                seen_last = s
                lines.append(s)
            transcript = " ".join(lines).strip()

            saved_path = None
            if args.get("saveToObsidian") and transcript:
                vault_dir = Path.home() / "Documents" / "SegundoCerebro" / "04-Transcricoes"
                vault_dir.mkdir(parents=True, exist_ok=True)
                safe_title = "".join(c if c.isalnum() or c in " -_" else "_" for c in title)[:65].strip() or f"youtube_{int(time.time())}"
                note_file = vault_dir / f"{safe_title}.md"
                fm = (
                    "---\n"
                    f"titulo: \"{safe_title}\"\n"
                    f"canal: \"{channel}\"\n"
                    f"url: \"{url}\"\n"
                    f"data: \"{time.strftime('%Y-%m-%d %H:%M')}\"\n"
                    "tags: [youtube, transcricao]\n"
                    "---\n\n"
                    f"# {title}\n\n"
                )
                note_file.write_text(fm + transcript[:55000], encoding="utf-8")
                saved_path = str(note_file)

            return {
                "ok": True,
                "title": title,
                "channel": channel,
                "durationSec": duration,
                "subtitleFile": chosen.name,
                "charCount": len(transcript),
                "truncated": len(transcript) > max_chars,
                "elapsedSec": round(time.perf_counter() - t0, 2),
                "transcript": transcript[:max_chars],
                "savedToObsidian": saved_path,
            }
        except Exception as e:
            return {"ok": False, "error": f"Erro ao extrair legenda do YouTube: {e}"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--op", default="")
    parser.add_argument("--json", default="")
    cli = parser.parse_args()

    if cli.json:
        payload = json.loads(cli.json)
    else:
        raw = sys.stdin.read().strip()
        payload = json.loads(raw) if raw else {}

    op = cli.op or payload.get("op", "status")
    args = payload.get("args", payload)

    handlers = {
        "status": op_status,
        "ffmpeg_process": op_ffmpeg_process,
        "magick_image": op_magick_image,
        "ytdlp_download": op_ytdlp_download,
        "whisper_transcribe": op_whisper_transcribe,
        "markitdown": op_markitdown,
        "create_document": op_create_document,
        "youtube_transcript": op_youtube_transcript,
    }
    fn = handlers.get(op)
    if not fn:
        res = {"ok": False, "error": f"Operação desconhecida: {op}"}
    else:
        try:
            res = fn(args)
        except Exception as exc:
            res = {"ok": False, "error": str(exc)}

    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
