import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROPOSALS_FILE = path.join(__dirname, 'proposals.json');

// --- In-Memory & File Storage Layer ---
let proposals = [];

const DEFAULT_SAMPLE_PROPOSAL = {
  id: 'prop-1',
  clientName: 'Acme Corp',
  projectTitle: 'Enterprise Cloud Infrastructure & Security Modernization',
  deliverables: '1. Multi-region AWS architecture design & VPC peering\n2. IAM Zero-Trust role audit & compliance enforcement\n3. Automated CI/CD deployment pipelines with rollback\n4. 24/7 incident monitoring and SRE runbook delivery',
  price: '$48,500',
  status: 'Draft',
  createdAt: '2026-11-28T12:00:00.000Z',
  updatedAt: '2026-11-28T12:00:00.000Z'
};

function loadProposals() {
  try {
    if (fs.existsSync(PROPOSALS_FILE)) {
      const data = fs.readFileSync(PROPOSALS_FILE, 'utf-8');
      const parsed = JSON.parse(data);
      if (Array.isArray(parsed) && parsed.length > 0) {
        proposals = parsed;
        console.log(`[Storage] Loaded ${proposals.length} proposals from proposals.json`);
        return;
      }
    }
  } catch (err) {
    console.error('[Storage] Error reading proposals.json:', err.message);
  }

  // Pre-seed with default sample proposal
  proposals = [DEFAULT_SAMPLE_PROPOSAL];
  saveProposalsToFile();
  console.log('[Storage] Initialized with sample proposal (Acme Corp)');
}

function saveProposalsToFile() {
  try {
    fs.writeFileSync(PROPOSALS_FILE, JSON.stringify(proposals, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Storage] Error saving to proposals.json:', err.message);
  }
}

// Load storage on startup
loadProposals();

// Helper to add proposal
function createProposal({ clientName, projectTitle, deliverables, price }) {
  const newProposal = {
    id: `prop-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    clientName: clientName || 'Untitled Client',
    projectTitle: projectTitle || 'Untitled Proposal',
    deliverables: deliverables || '',
    price: price || '$0',
    status: 'Draft',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  proposals.unshift(newProposal);
  saveProposalsToFile();
  console.log(`[DealRoom] Created proposal ${newProposal.id} for "${newProposal.clientName}"`);
  return newProposal;
}

// --- Express App Setup ---
const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Serve static frontend files from public/
app.use(express.static(path.join(__dirname, 'public')));

// --- MCP Server Factory ---
// Creates a configured McpServer instance with the create_proposal tool
function createMcpServerInstance() {
  const server = new McpServer({
    name: 'dealroom-mcp',
    version: '1.0.0'
  });

  // Register MCP Tool: create_proposal
  server.tool(
    'create_proposal',
    'Create a new B2B client proposal in DealRoom with Draft status',
    {
      clientName: z.string().describe('Name of the client organization (e.g. "Acme Corp")'),
      projectTitle: z.string().describe('Title of the project or proposal (e.g. "Cloud Migration")'),
      deliverables: z.string().describe('Detailed list of scope of work or deliverables'),
      price: z.string().describe('Total investment or price for the proposal (e.g. "$48,500")')
    },
    async ({ clientName, projectTitle, deliverables, price }) => {
      const created = createProposal({ clientName, projectTitle, deliverables, price });
      return {
        content: [
          {
            type: 'text',
            text: `Proposal created successfully!\n- ID: ${created.id}\n- Client: ${created.clientName}\n- Title: ${created.projectTitle}\n- Price: ${created.price}\n- Status: ${created.status}\n\nThe proposal is saved in memory and proposals.json, and is now visible in the DealRoom portal.`
          }
        ]
      };
    }
  );

  return server;
}

// =========================================================================
// 1. MCP SSE Transport Endpoints (/sse & /messages)
// =========================================================================
const sseSessions = new Map();

// GET /sse - Client establishes SSE stream
app.get('/sse', async (req, res) => {
  console.log('[MCP SSE] New client connection request to /sse');
  
  // Set headers explicitly for SSE compatibility
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  const transport = new SSEServerTransport('/messages', res);
  const mcpServer = createMcpServerInstance();

  const sessionId = transport.sessionId;
  sseSessions.set(sessionId, { transport, mcpServer });
  console.log(`[MCP SSE] Session established: ${sessionId}`);

  res.on('close', () => {
    console.log(`[MCP SSE] Connection closed for session: ${sessionId}`);
    sseSessions.delete(sessionId);
  });

  try {
    await mcpServer.connect(transport);
  } catch (err) {
    console.error(`[MCP SSE] Error connecting transport for session ${sessionId}:`, err);
    sseSessions.delete(sessionId);
  }
});

// POST /messages - Client posts MCP messages back
app.post('/messages', async (req, res) => {
  const sessionId = req.query.sessionId;
  let session = sessionId ? sseSessions.get(sessionId) : null;

  // Fallback if only one session exists and sessionId was not specified in query
  if (!session && sseSessions.size === 1) {
    session = sseSessions.values().next().value;
  }

  if (!session) {
    return res.status(404).json({
      error: 'Session not found',
      message: `No active SSE session found for sessionId=${sessionId}. Active sessions: ${sseSessions.size}`
    });
  }

  try {
    await session.transport.handlePostMessage(req, res, req.body);
  } catch (err) {
    console.error('[MCP SSE] Error handling post message:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

// =========================================================================
// 2. MCP Streamable HTTP Transport Endpoints (/mcp - POST, GET, DELETE)
// =========================================================================
// Map of active Streamable HTTP session transports: sessionId -> { transport, mcpServer }
const streamableSessions = new Map();

const handleStreamableMcp = async (req, res) => {
  const sessionId = req.headers['mcp-session-id'];
  let session = sessionId ? streamableSessions.get(sessionId) : null;

  if (!session) {
    // If request includes a sessionId that doesn't exist and it's not a new session init
    if (sessionId) {
      return res.status(404).json({
        error: 'Session not found',
        message: `No active session for sessionId=${sessionId}`
      });
    }

    // Only POST requests without a session ID can initialize a new session
    if (req.method !== 'POST') {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Initialization request must be POST'
      });
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true
    });
    const mcpServer = createMcpServerInstance();

    transport.onclose = () => {
      if (transport.sessionId) {
        console.log(`[MCP Streamable HTTP] Session closed: ${transport.sessionId}`);
        streamableSessions.delete(transport.sessionId);
      }
    };

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
      if (transport.sessionId) {
        streamableSessions.set(transport.sessionId, { transport, mcpServer });
        console.log(`[MCP Streamable HTTP] Session initialized: ${transport.sessionId}`);
      }
    } catch (err) {
      console.error('[MCP Streamable HTTP] Error handling initialization request:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      }
    }
  } else {
    try {
      await session.transport.handleRequest(req, res, req.body);
      if (req.method === 'DELETE') {
        console.log(`[MCP Streamable HTTP] Session terminated via DELETE: ${sessionId}`);
        streamableSessions.delete(sessionId);
      }
    } catch (err) {
      console.error(`[MCP Streamable HTTP] Error handling request for session ${sessionId}:`, err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      }
    }
  }
};

app.post('/mcp', handleStreamableMcp);
app.get('/mcp', handleStreamableMcp);
app.delete('/mcp', handleStreamableMcp);

// =========================================================================
// 3. REST API Endpoints
// =========================================================================

// GET /api/proposals - List all proposals
app.get('/api/proposals', (req, res) => {
  res.json(proposals);
});

// GET /api/proposals/:id - Get single proposal
app.get('/api/proposals/:id', (req, res) => {
  const proposal = proposals.find(p => p.id === req.params.id);
  if (!proposal) {
    return res.status(404).json({ error: 'Proposal not found' });
  }
  res.json(proposal);
});

// POST /api/proposals - Create a proposal via REST API
app.post('/api/proposals', (req, res) => {
  const { clientName, projectTitle, deliverables, price } = req.body;
  const created = createProposal({
    clientName: clientName || 'New Client',
    projectTitle: projectTitle || 'New Proposal',
    deliverables: deliverables || '',
    price: price || '$0'
  });
  res.status(201).json(created);
});

// PUT /api/proposals/:id - Update proposal in Editor mode
app.put('/api/proposals/:id', (req, res) => {
  const proposal = proposals.find(p => p.id === req.params.id);
  if (!proposal) {
    return res.status(404).json({ error: 'Proposal not found' });
  }

  const { clientName, projectTitle, deliverables, price, status } = req.body;

  if (clientName !== undefined) proposal.clientName = clientName;
  if (projectTitle !== undefined) proposal.projectTitle = projectTitle;
  if (deliverables !== undefined) proposal.deliverables = deliverables;
  if (price !== undefined) proposal.price = price;
  if (status !== undefined) proposal.status = status;
  proposal.updatedAt = new Date().toISOString();

  saveProposalsToFile();
  console.log(`[DealRoom] Updated proposal ${proposal.id}`);
  res.json(proposal);
});

// POST /api/proposals/:id/approve - Client approves and signs proposal
app.post('/api/proposals/:id/approve', (req, res) => {
  const proposal = proposals.find(p => p.id === req.params.id);
  if (!proposal) {
    return res.status(404).json({ error: 'Proposal not found' });
  }

  proposal.status = 'Approved';
  proposal.approvedAt = new Date().toISOString();
  proposal.updatedAt = new Date().toISOString();

  saveProposalsToFile();
  console.log(`[DealRoom] Proposal ${proposal.id} APPROVED by client at ${proposal.approvedAt}`);
  res.json(proposal);
});

// DELETE /api/proposals/:id - Delete a proposal
app.delete('/api/proposals/:id', (req, res) => {
  const index = proposals.findIndex(p => p.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Proposal not found' });
  }
  const deleted = proposals.splice(index, 1)[0];
  saveProposalsToFile();
  console.log(`[DealRoom] Deleted proposal ${deleted.id}`);
  res.json({ message: 'Proposal deleted', id: deleted.id });
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'DealRoom',
    activeSseSessions: sseSessions.size,
    activeStreamableSessions: streamableSessions.size,
    proposalsCount: proposals.length,
    timestamp: new Date().toISOString()
  });
});

// Catch-all to serve index.html for SPA client navigation
app.get('*', (req, res, next) => {
  if (req.accepts('html')) {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  } else {
    next();
  }
});

// Start the server
const server = app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`🚀 DealRoom Server running on http://localhost:${PORT}`);
  console.log(`📡 MCP SSE Endpoint:            http://localhost:${PORT}/sse`);
  console.log(`💬 MCP Messages POST:           http://localhost:${PORT}/messages`);
  console.log(`🌊 MCP Streamable HTTP (/mcp):  http://localhost:${PORT}/mcp`);
  console.log(`📄 Web UI Portal:               http://localhost:${PORT}`);
  console.log(`====================================================`);
});

export default app;
