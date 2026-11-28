# DealRoom — B2B Client Proposal & Approval Portal with MCP

DealRoom is an interactive B2B client proposal and approval portal built with a single-server Node.js + Express architecture, zero AI APIs/keys, and native Model Context Protocol (MCP) integration over Server-Sent Events (SSE).

---

## 🌟 Features

- **Single-Server Architecture**: Runs Node.js + Express serving the REST API, MCP tool server, and single-page web UI on `process.env.PORT || 3000`.
- **Zero AI APIs or Keys**: Pure protocol implementation. Claude or any MCP-compatible AI agent invokes tools directly over standard MCP SSE transport.
- **MCP Tool `create_proposal`**:
  - Inputs: `clientName`, `projectTitle`, `deliverables`, `price`
  - Saves in memory and persists to `proposals.json` in `'Draft'` status.
  - Pre-seeded with sample proposal: **Acme Corp**.
- **Interactive Web UI (`public/index.html`)**:
  - Built with **Tailwind CSS CDN** (no build steps, instant 1-click deploy on Render.com).
  - **Left Sidebar**: Real-time auto-refreshing proposals list (every 3 seconds).
  - **Editor Mode**: Interactive editor to update `clientName`, `projectTitle`, `deliverables`, and `price` with instantaneous save (`PUT /api/proposals/:id`).
  - **Public Client View**: Clean, executive client presentation with an **"Approve & Sign Proposal"** button (`POST /api/proposals/:id/approve`) that updates status to `'Approved'`.

---

## 🚀 Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Start Server
```bash
npm start
# or: node server.js
```

The portal will be live at:
- Web UI: **http://localhost:3000**
- MCP SSE Endpoint: **http://localhost:3000/sse**
- MCP Messages: **http://localhost:3000/messages**
- MCP Streamable HTTP: **http://localhost:3000/mcp** (POST, GET, DELETE)


---

## 🤖 Connecting to Claude Desktop

Add DealRoom to your Claude Desktop configuration (`claude_desktop_config.json`):

- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "dealroom": {
      "url": "http://localhost:3000/sse"
    }
  }
}
```

Restart Claude Desktop, and ask Claude:
> *"Create a new proposal in DealRoom for Globex Corp for a $60,000 security audit."*

Claude will call `create_proposal`, and the new proposal will appear in the DealRoom sidebar within 3 seconds!

---

## 📡 REST API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/proposals` | List all proposals |
| `GET` | `/api/proposals/:id` | Get single proposal by ID |
| `POST` | `/api/proposals` | Create proposal (`clientName`, `projectTitle`, `deliverables`, `price`) |
| `PUT` | `/api/proposals/:id` | Update proposal fields |
| `POST` | `/api/proposals/:id/approve` | Approve & sign proposal (sets status to `'Approved'`) |
| `DELETE` | `/api/proposals/:id` | Delete proposal |
| `GET` | `/api/health` | Server health and active session count |

---

## ☁️ 1-Click Deployment on Render.com

1. Push this repository to GitHub.
2. In Render Dashboard, click **New Web Service** and connect the repository.
3. Configure:
   - **Environment**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
4. Deploy! Render will provide a public HTTPS URL (e.g., `https://dealroom-mcp.onrender.com`).
