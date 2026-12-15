# Tattoo — Assistente Virtual por Voz IA para Windows

Assistente pessoal flutuante em tempo real para Windows usando a **Gemini Live API** (áudio nativo de baixíssima latência), com esfera 3D neon sempre no topo, visão em tempo real da tela, controle cirúrgico de janelas e aplicativos, legendas flutuantes, WhatsApp Web conectado e integração com o **Google Antigravity**.

> **Download pronto para Windows (sem precisar programar):**
> Acesse a [Release v2.1.0](https://github.com/Evandrotattoo/assistente-voz/releases/tag/v2.1.0) e baixe **`Tattoo-Portatil-2.1.0.exe`** (ou o instalador **`Tattoo-Setup-2.1.0.exe`**) junto com o **`Guia_Tattoo_Assistente_IA.pdf`**.

---

## Como usar (em 3 passos)

1. **Baixe e abra:** execute **`Tattoo-Portatil-2.1.0.exe`** (da [Release](https://github.com/Evandrotattoo/assistente-voz/releases/tag/v2.1.0)) — ou, se clonou o repositório, dê um duplo clique em **`Iniciar Assistente.bat`**.
2. **Crie sua chave gratuita da Gemini API:**
   - Acesse [aistudio.google.com/apikey](https://aistudio.google.com/apikey) com sua conta Google.
   - Clique em **Create API key** e copie a chave gerada (`AIza...`).
3. **Configure e fale:**
   - Clique na esfera do Tattoo → **Configurar** → cole sua chave da API Gemini, escolha sua voz em português e salve.
   - Aperte **`Alt + Espaço`** (ou clique em **Iniciar voz**) e comece a conversar!

---

## Principais Recursos

- **Voz em Tempo Real (Gemini Live API):** conversa natural em português com modo *Chamar Tattoo* (wake word) ou conversa contínua e proteção contra eco.
- **Olhos em Tempo Real & Recortar Tela:** ative `Alt + V` para o Tattoo enxergar seu monitor, ou clique em **Recortar Tela** para selecionar qualquer área e pedir leitura ou explicação.
- **Controle Cirúrgico de Janelas, Apps e Volume:** abre qualquer programa instalado no Windows, encaixa janelas à esquerda/direita, move entre monitores e ajusta o **volume individual de um app específico** (*"abaixa só o Spotify para 30%"*).
- **Anotações na Tela:** desenha anéis neon, caixas, setas e legendas transparentes sobre a tela sem bloquear cliques.
- **Legendas Flutuantes:** tradução sincronizada de letras de músicas (YouTube/Spotify) e tradutor visual de legendas/textos na tela.
- **WhatsApp Web + Modo Foco & VIP:** leia e envie mensagens por voz; ative o Modo Foco ou o Horário de Silêncio (*Quiet Hours*) para segurar notificações comuns e liberar apenas contatos VIP e urgências.
- **Memória Persistente, Tarefas, Lembretes e Clima:** lembra suas preferências em 3 camadas, gerencia tarefas/lembretes falados, consulta clima estruturado (MET Norway), pesquisa no Google em tempo real e organiza arquivos com **Desfazer (Undo)**.
- **Integração com Google Antigravity & MCPs:** suporte opcional a servidores MCP (Obsidian/Segundo Cérebro com proteção `_raw` somente leitura, VS Code, Media Pro com FFmpeg/ImageMagick, 2TDraw, 2TStudio).
- **⚡ Modo Zeus (Aba dedicada no visual do Tattoo):** Perfis de Ambiente com 1 clique (*Gravação, Manutenção, Jogo, Normal*), Detector **"É Golpe?"**, Gerador de Senhas Fortes, Saúde de SSD/Volumes, Teste de DNS & Ping, Limpeza Segura de Temporários, Catálogo & Atualizações via `winget`, Detector de Arquivos Duplicados, Backup Rápido (`robocopy`), OCR Nativo do Windows (`Windows.Media.Ocr`), Pomodoro e Lembrete Diário de Remédios.
- **Privacidade 100% Local:** sua chave da API, configurações, tarefas e histórico ficam salvos apenas no seu próprio computador.

---

## Atalhos Globais

| Atalho | Ação |
|---|---|
| `Alt + Espaço` | Iniciar voz / Mutar e desmutar microfone |
| `Alt + T` | Mostrar ou esconder a esfera flutuante |
| `Alt + V` | Ligar ou desligar os Olhos (ver monitor em tempo real) |
| `Alt + M` | Alternar modo de escuta |

---

## Créditos, Inspirações e Fontes de Estudo

O **Tattoo** é fruto de estudo, evolução contínua e adaptação de diversas ideias brilhantes da comunidade open-source. Deixamos aqui o reconhecimento às bases e referências que contribuíram para este projeto:

- **Aura (Base inicial):** protótipo original de assistente virtual por voz em Electron com esfera flutuante e integração ao Google Antigravity, que evoluiu para o **Tattoo**.
- **Mark LVII & Mark LVIII** (*por [FatihMakes](https://www.youtube.com/@FatihMakes)*): referência de arquitetura para memória em 3 camadas, controle cirúrgico de janelas por nome, volume individual por aplicativo, descoberta de aplicativos instalados no Windows, clima estruturado (MET Norway), Horário de Silêncio (*Quiet Hours*) e personalização de temas do HUD.
- **Jarvis** (*por [Eric Tech](https://github.com/EricTechPro/jarvis), baseado em [Roamies](https://github.com/KenKaiii/Roamies) de Ken Kai*): referência para apontador e desenho transparente sobre a tela, recorte de área (*Area Ask*), trava de segurança `HANDS_OFF`, `LoopGuard` e proteção `_raw` somente leitura no Segundo Cérebro.
- **Assistente Zeus** (*por [Xerife Tech](https://xerifetech.com)*): inspiração conceitual para o **Modo Zeus** implementado do zero no Tattoo (perfis de ambiente, detector anti-golpe, diagnóstico de DNS/SSD, catálogo `winget`, arquivos duplicados, backup rápido, Pomodoro e lembrete de remédios).
- **Outras tecnologias e referências estudadas:**
  - **Google Gemini Live API** & **Google Antigravity** — motor de voz multimodal em tempo real e agente de desenvolvimento.
  - **Browser Use** — conceito de indexação DOM para automação confiável no Chrome via CDP.
  - **Windows-MCP** — automação nativa via UI Automation no Windows.
  - **Mem0** — conceito de memória semântica persistente.
  - **Handy** — ideia de corretor fonético para vocabulário personalizado em PT-BR.
  - **Kyutai Pocket TTS**, **Faster-Whisper**, **Indra OCR**, **Microsoft MarkItDown**, **FFmpeg** e **ImageMagick** — motores locais opcionais para recursos offline e processamento de mídia.
