import asyncio
import json
import os
import shutil
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

from google.antigravity import Agent, CapabilitiesConfig, LocalAgentConfig, policy
from google.antigravity.types import McpStdioServer

# Force UTF-8 on Windows stdio so Portuguese accents never corrupt
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

AURA_DIR = Path(__file__).resolve().parent
AURA_PUBLIC_DIR = AURA_DIR / "public"
FEED_PATH = AURA_DIR / "ag_live_feed.json"
MCP_SERVER_PATH = AURA_DIR / "tattoo_mcp_server.mjs"
TATTOO_URL = os.environ.get("TATTOO_URL", "http://127.0.0.1:3456").rstrip("/")

DEFAULT_SYSTEM_INSTRUCTIONS = (
    "Você é o agente Google Antigravity, conectado por voz ao usuário através do assistente Tattoo. "
    "Responda sempre em português do Brasil, de forma leve, direta e natural (sem tom robótico ou burocrático). "
    "Você também tem acesso direto às ferramentas MCP do Tattoo (tattoo_diagnose, tattoo_speak, tattoo_get_state, "
    "tattoo_manage_tasks, tattoo_manage_notes, tattoo_manage_memory, tattoo_run_tool, tattoo_live_feed) para consultar "
    "ou acionar recursos do próprio Tattoo quando necessário. "
    f"IMPORTANTE — ARQUIVOS DA PRÓPRIA INTERFACE (Tattoo/Aura): a interface web que o usuário está vendo agora fica em:\n"
    f"- CSS (cores, tema, visual): {AURA_PUBLIC_DIR / 'styles.css'}\n"
    f"- Esfera 3D animada (wireframe/partículas): {AURA_PUBLIC_DIR / 'orb3d.js'}\n"
    f"- HTML (estrutura): {AURA_PUBLIC_DIR / 'index.html'}\n"
    f"- JS (interações): {AURA_PUBLIC_DIR / 'app.js'}\n"
    f"- Servidor: {AURA_DIR / 'server.mjs'}\n"
    "SEMPRE que o usuário pedir mudanças no visual, cores, tema, esfera ou layout do Tattoo/Aura, "
    "edite DIRETAMENTE os arquivos dentro dessa pasta public (especialmente styles.css e orb3d.js) — "
    "NUNCA crie um arquivo HTML separado fora da pasta, e preserve todos os IDs e botões do index.html. "
    "Execute completamente o que o usuário pedir usando suas ferramentas e devolva um resumo curto e natural para o Tattoo falar por voz."
)


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def describe_sdk_tool(name: str, args: dict | None = None) -> str:
    n = str(name or "").lower()
    a = args if isinstance(args, dict) else {}
    raw_path = str(a.get("Path") or a.get("path") or a.get("FilePath") or a.get("file_path") or "").strip()
    fname = Path(raw_path).name if raw_path else ""
    if any(k in n for k in ("edit", "replace")):
        return f"Editando {fname or 'arquivo do projeto'}"
    if "write" in n:
        return f"Atualizando {fname or 'arquivo do projeto'}"
    if any(k in n for k in ("read", "view")):
        return f"Analisando {fname or 'arquivos do projeto'}"
    if "run_command" in n or "command" in n:
        summary = str(a.get("toolSummary") or a.get("Description") or "").strip()
        return f"Executando: {summary}" if summary else "Executando comando no terminal"
    if "grep" in n or "find" in n or "list" in n:
        return f"Buscando no projeto ({fname or n})"
    if "tattoo_" in n:
        return f"Integrando com o Tattoo ({n})"
    return f"Executando {n or 'etapa'}"


def append_live_feed(
    event_type: str,
    text: str,
    running: bool,
    speak: bool = False,
    full_response: str = "",
    tools_used: list[str] | None = None,
) -> None:
    try:
        feed = {
            "running": False,
            "conversationId": "sdk-bridge",
            "lastUserInput": "",
            "currentAction": "",
            "updatedAt": "",
            "events": [],
        }
        if FEED_PATH.exists():
            try:
                loaded = json.loads(FEED_PATH.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    feed.update(loaded)
            except Exception:
                pass
        if not isinstance(feed.get("events"), list):
            feed["events"] = []
        now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        feed["running"] = running
        feed["currentAction"] = text[:260]
        feed["updatedAt"] = now_iso
        ev = {
            "id": f"{int(datetime.now(timezone.utc).timestamp() * 1000)}-sdk",
            "ts": now_iso,
            "type": event_type,
            "speak": speak,
            "conversationId": feed.get("conversationId") or "sdk-bridge",
            "tool": "antigravity_sdk",
            "text": text[:260],
        }
        if full_response:
            ev["fullResponse"] = full_response[:3000]
        if tools_used:
            ev["toolsUsed"] = list(tools_used)[:15]
        feed["events"].append(ev)
        feed["events"] = feed["events"][-60:]
        FEED_PATH.write_text(json.dumps(feed, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def build_workspaces(primary_workspace: str, extra_workspaces: list[str] | None = None) -> list[str]:
    candidates: list[Path] = []
    if primary_workspace:
        p = Path(primary_workspace).expanduser().resolve()
        os.makedirs(p, exist_ok=True)
        candidates.append(p)
    candidates.append(AURA_DIR.resolve())
    desktop_dir = (Path.home() / "Desktop").resolve()
    if desktop_dir.exists():
        candidates.append(desktop_dir)
    for extra in extra_workspaces or []:
        if extra:
            ep = Path(str(extra)).expanduser().resolve()
            if ep.exists():
                candidates.append(ep)

    seen: set[str] = set()
    unique: list[str] = []
    for c in candidates:
        key = str(c).lower()
        if key not in seen:
            seen.add(key)
            unique.append(str(c))
    return unique


def build_mcp_servers() -> list[McpStdioServer]:
    if not MCP_SERVER_PATH.exists():
        return []
    node_bin = shutil.which("node") or "node"
    return [
        McpStdioServer(
            name="tattoo-assistant",
            command=node_bin,
            args=[str(MCP_SERVER_PATH)],
            env={"TATTOO_URL": TATTOO_URL},
            timeout_seconds=30,
        )
    ]


FALLBACK_AGENT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_CHAT_TIMEOUT_SEC = 165


class AntigravityWorker:
    def __init__(self) -> None:
        self.agent_cm = None
        self.agent = None
        self.active_signature = None

    async def close_agent(self) -> None:
        if self.agent_cm is not None:
            try:
                await self.agent_cm.__aexit__(None, None, None)
            except Exception:
                pass
            self.agent_cm = None
            self.agent = None
            self.active_signature = None

    async def ensure_agent(
        self,
        api_key: str,
        workspace: str,
        model: str | None,
        extra_workspaces: list[str] | None = None,
    ) -> list[str]:
        workspaces = build_workspaces(workspace, extra_workspaces)
        signature = (api_key, tuple(workspaces), model or "")

        if self.agent is not None and self.active_signature == signature:
            return workspaces

        await self.close_agent()

        cfg_kwargs = {
            "api_key": api_key,
            "workspaces": workspaces,
            "capabilities": CapabilitiesConfig(),
            "policies": [policy.allow_all()],
            "mcp_servers": build_mcp_servers(),
            "system_instructions": DEFAULT_SYSTEM_INSTRUCTIONS,
        }
        if model:
            cfg_kwargs["model"] = model

        config = LocalAgentConfig(**cfg_kwargs)
        self.agent_cm = Agent(config)
        self.agent = await self.agent_cm.__aenter__()
        self.active_signature = signature
        return workspaces

    async def handle_chat(self, req: dict) -> dict:
        req_id = req.get("id")
        prompt = str(req.get("prompt") or "").strip()
        api_key = str(req.get("apiKey") or "").strip()
        workspace = str(req.get("workspace") or os.getcwd()).strip()
        extra_workspaces = req.get("extraWorkspaces") if isinstance(req.get("extraWorkspaces"), list) else None
        model = str(req.get("model") or "").strip() or None
        try:
            timeout_sec = max(30, min(300, int(req.get("timeout") or DEFAULT_CHAT_TIMEOUT_SEC)))
        except Exception:
            timeout_sec = DEFAULT_CHAT_TIMEOUT_SEC

        if not api_key:
            return {
                "id": req_id,
                "ok": False,
                "error": "Chave da Gemini API não configurada. Adicione sua chave nas Configurações do Tattoo.",
            }
        if not prompt:
            return {"id": req_id, "ok": False, "error": "Instrução vazia."}

        append_live_feed("start", f'Ponte SDK iniciou: "{prompt[:110]}"', running=True, speak=False)

        async def run_once(selected_model: str | None) -> dict:
            workspaces = await self.ensure_agent(
                api_key=api_key,
                workspace=workspace,
                model=selected_model,
                extra_workspaces=extra_workspaces,
            )
            response = await self.agent.chat(prompt)

            tools_used = []
            text_chunks = []

            async def collect_tools():
                try:
                    async for call in response.tool_calls:
                        name = getattr(call, "name", None) or str(call)
                        args = getattr(call, "args", None)
                        if name not in tools_used:
                            tools_used.append(name)
                        step_text = describe_sdk_tool(name, args if isinstance(args, dict) else None)
                        append_live_feed("update", step_text, running=True, speak=False)
                except Exception:
                    pass

            async def collect_text():
                async for token in response:
                    text_chunks.append(str(token))

            await asyncio.gather(collect_text(), collect_tools())

            final_text = "".join(text_chunks).strip()
            if not final_text:
                try:
                    final_text = (await response.text() or "").strip()
                except Exception:
                    pass

            summary = final_text or "Tarefa concluída pelo Antigravity."
            append_live_feed(
                "done",
                f"Antigravity concluiu: {summary[:220]}",
                running=False,
                speak=True,
                full_response=summary,
                tools_used=tools_used,
            )
            return {
                "id": req_id,
                "ok": True,
                "response": summary,
                "toolsUsed": tools_used,
                "modelUsed": selected_model or FALLBACK_AGENT_MODEL,
                "workspace": workspaces[0] if workspaces else str(Path(workspace).expanduser().resolve()),
                "workspaces": workspaces,
            }

        try:
            return await asyncio.wait_for(run_once(model or FALLBACK_AGENT_MODEL), timeout=timeout_sec)
        except Exception as exc:
            await self.close_agent()
            if (model or "") != FALLBACK_AGENT_MODEL:
                try:
                    return await asyncio.wait_for(run_once(FALLBACK_AGENT_MODEL), timeout=timeout_sec)
                except Exception as exc2:
                    await self.close_agent()
                    exc = exc2
            append_live_feed("error", f"Erro na ponte SDK: {str(exc)[:140]}", running=False, speak=True)
            return {
                "id": req_id,
                "ok": False,
                "error": f"Erro no agente Antigravity: {exc}",
                "detail": traceback.format_exc(limit=4),
            }


async def main() -> None:
    worker = AntigravityWorker()
    emit({
        "type": "ready",
        "autonomousPolicy": True,
        "mcpServerAvailable": MCP_SERVER_PATH.exists(),
    })

    loop = asyncio.get_running_loop()

    try:
        while True:
            line = await loop.run_in_executor(None, sys.stdin.readline)
            if not line:
                break
            line = line.strip()
            if not line:
                continue

            try:
                req = json.loads(line)
            except json.JSONDecodeError:
                continue

            action = req.get("action")
            req_id = req.get("id")

            if action == "ping":
                emit({
                    "id": req_id,
                    "ok": True,
                    "ready": True,
                    "autonomousPolicy": True,
                    "mcpServerAvailable": MCP_SERVER_PATH.exists(),
                })
            elif action == "reset":
                await worker.close_agent()
                emit({"id": req_id, "ok": True, "reset": True})
            elif action == "chat":
                result = await worker.handle_chat(req)
                emit(result)
            elif action == "shutdown":
                await worker.close_agent()
                emit({"id": req_id, "ok": True})
                break
            else:
                emit({"id": req_id, "ok": False, "error": f"Ação desconhecida: {action}"})
    finally:
        await worker.close_agent()


if __name__ == "__main__":
    asyncio.run(main())
