# MCP Server — Grundlagen & Architektur

> Kurzanleitung basierend auf dem eyedia MCP Server (`de.eyedia/website-checker`)

## Was ist ein MCP Server?

Ein MCP Server (Model Context Protocol) stellt **Werkzeuge (Tools) für KI-Agenten** bereit. Statt Webseiten für Menschen liefert er strukturierte Ergebnisse für Claude, GPT und andere AI-Agents.

| | Website | MCP Server |
|---|---|---|
| **Client** | Browser | AI-Agent (Claude, GPT...) |
| **Sprache** | HTML/CSS/JS | JSON-RPC |
| **Request** | `GET /preise` | `tools/call check_ai_readiness` |
| **Response** | HTML-Seite | Text-Ergebnis |
| **Hosting** | Docker + Caddy | Docker + Caddy |

## Architektur: Wie funktioniert der Endpoint?

```
Client (Claude) → mcp.eyedia.de/mcp → Caddy (Reverse Proxy) → Docker Container (Port 3000) → Express + MCP SDK
```

Der Endpoint (`https://mcp.eyedia.de/mcp`) ist die Tür. Der Code dahinter macht die Arbeit:

1. **Client sendet `tools/list`** → Server antwortet mit allen verfügbaren Tools
2. **Client sendet `tools/call`** mit Tool-Name und Parametern → Server führt die Logik aus und gibt das Ergebnis zurück

Die Infrastruktur ist identisch zu einer Website — gleicher VPS, gleicher Reverse Proxy, gleicher Deploy-Workflow.

## Dateistruktur

| Datei | Funktion |
|---|---|
| `src/server.ts` | Tool-Definitionen (check_ard, check_llms_txt, check_ai_readiness) |
| `src/index.ts` | Express-Server, Auth, Rate Limiting, Endpoints |
| `src/ssrf.ts` | SSRF-geschützter HTTP-Client (tryFetch) |
| `src/monitoring.ts` | Request-Logging für Loki |
| `src/a2a.ts` | A2A-Handler (Agent-to-Agent Protokoll) |
| `server.json` | MCP Registry Metadaten (Name, Version, Endpoint) |

## Tool-Definition: Aufbau eines MCP Tools

Es gibt **keine Library mit vordefinierten Tools**. Jedes Tool wird selbst definiert — Name, Beschreibung, Parameter und Logik sind komplett frei wählbar.

```typescript
server.tool(
  "check_schema_org",              // Name (frei wählbar)
  "Validates Schema.org JSON-LD",  // Beschreibung (für den AI-Agent)
  { url: z.string().url() },       // Parameter (Zod Schema)
  { readOnlyHint: true },          // Annotations
  async ({ url }) => {             // Deine Logik
    // HTML fetchen, JSON-LD parsen, validieren...
    return { content: [{ type: "text", text: "Ergebnis" }] };
  }
);
```

Das MCP SDK (`@modelcontextprotocol/sdk`) liefert nur das **Framework** — Registrierung, Protokoll, Transport. Was das Tool tut, schreibst du selbst.

## Kosten & Token-Verbrauch

Ein MCP Tool-Server verbraucht **keine LLM-Tokens**. Er macht reine HTTP-Requests und parst die Antworten deterministisch — kein KI-Modell wird aufgerufen.

- `check_ai_readiness`: 5 HTTP-Requests → ca. 0,0001 € pro Call
- Laufende Kosten: Nur der Hetzner VPS-Anteil (minimal, geteilte Ressourcen)

Die Tokens werden auf der **Client-Seite** verbraucht. Wenn jemand den Server in Claude einbindet, zahlt der Nutzer seine Claude-Tokens — nicht du.

## Verzeichnisse & Sichtbarkeit

| Plattform | Status | Kontrolle |
|---|---|---|
| **mcptry** | 100/100 | Voll — Score, Claim, Verification |
| **MCP Registry** | `de.eyedia/website-checker` v1.2.1 | Voll — Domain-Auth, Publish CLI |
| **Glama** | Quality Score A, claimed | Voll — GitHub-Login |
| **awesome-mcp-servers** | PR wartet auf Merge | PR-basiert |
| **mcp.so** | Bezahlt ($39) | Submission |
| **LobeHub** | Automatisch gelistet | Kein Einfluss — GitHub-Scan |

### Wichtige Metadaten-Dateien

- `server.json` — MCP Registry (Name, Version, Endpoint, Icons)
- `glama.json` — Glama Maintainer-Claim
- `README.md` — Badges, Beschreibung, Quickstart

## Server erweitern: Neue Tools hinzufügen

1. Neues `server.tool(...)` in `src/server.ts` einfügen
2. Version in `server.json` bumpen
3. Push zu GitHub
4. VPS: `git pull && docker compose up -d --build`
5. MCP Registry: `mcp-publisher publish --server-json server.json --key mcp-registry-key.pem`
6. mcptry scannt automatisch beim nächsten Check

### Mögliche neue Tools

| Tool | Beschreibung |
|---|---|
| `check_schema_org` | Detaillierte Schema.org JSON-LD Validierung |
| `check_robots_txt` | AI-Crawler-Regeln analysieren, Content-Signal |
| `check_mcp_discovery` | /.well-known/mcp.json, agent-card.json prüfen |
| `check_accessibility` | Barrierefreiheit für AI-Agents |

## Deploy-Workflow

```bash
# 1. Lokal entwickeln
cd ~/Claude_Code_Projekte/eyedia-mcp
# Code ändern in src/server.ts

# 2. Push
git add . && git commit -m "Add new tool" && git push

# 3. VPS deployen
ssh root@95.217.177.66
cd /opt/eyedia/apps/eyedia-mcp
git pull && docker compose up -d --build

# 4. Registry aktualisieren (optional, bei neuer Version)
mcp-publisher login http -domain eyedia.de -private-key "..." -algorithm ecdsap384
mcp-publisher publish --server-json server.json --key mcp-registry-key.pem
```
