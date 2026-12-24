/**
 * OpenAE Copilot — Built-in Local MCP Server (JSON-RPC 2.0 over HTTP)
 * Exposes all After Effects tools on http://127.0.0.1:<port>/mcp
 * Emits real-time tool-call lifecycle events so the CEP chat UI renders live tool steps
 * even when driven by external CLI agents (agy, claude, codex) or external MCP clients!
 */

const http = require('http');
const { TOOL_DEFINITIONS, executeTool } = require('./tools');

class LocalMCPServer {
    constructor() {
        this.server = null;
        this.port = 48912;
        this.running = false;
        this.observer = null;
        this._callSeq = 0;
    }

    setToolObserver(observer) {
        this.observer = observer || null;
    }

    async _handleJsonRpc(msg) {
        const { id, method, params } = msg || {};

        if (method === 'initialize') {
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    protocolVersion: '2025-03-26',
                    capabilities: { tools: {} },
                    serverInfo: { name: 'openae-copilot', version: '1.3.0' }
                }
            };
        }

        if (method === 'notifications/initialized' || method === 'ping') {
            return id !== undefined ? { jsonrpc: '2.0', id, result: {} } : null;
        }

        if (method === 'tools/list') {
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    tools: TOOL_DEFINITIONS.map(t => ({
                        name: t.name,
                        description: t.description,
                        inputSchema: t.inputSchema
                    }))
                }
            };
        }

        if (method === 'tools/call') {
            const toolName = params && params.name;
            const toolArgs = (params && params.arguments) || {};
            const callId = `mcp_${++this._callSeq}`;
            const obs = this.observer;

            if (obs && obs.confirmScript && toolName === 'run_extendscript') {
                const okToRun = await obs.confirmScript(toolArgs.code || '');
                if (!okToRun) {
                    return {
                        jsonrpc: '2.0',
                        id,
                        result: {
                            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'User declined to execute this ExtendScript.' }) }],
                            isError: true
                        }
                    };
                }
            }

            if (obs && obs.onToolStart) {
                try { obs.onToolStart(callId, toolName, toolArgs); } catch (_) {}
            }

            try {
                const res = await executeTool(toolName, toolArgs);
                if (obs && obs.onToolEnd) {
                    try { obs.onToolEnd(callId, toolName, toolArgs, res); } catch (_) {}
                }

                const content = [];
                if (res && res._image) {
                    const img = res._image;
                    const rest = { ...res };
                    delete rest._image;
                    content.push({ type: 'text', text: JSON.stringify(rest, null, 2) });
                    content.push({ type: 'image', data: img.base64, mimeType: img.mimeType });
                } else {
                    content.push({ type: 'text', text: JSON.stringify(res, null, 2) });
                }
                return {
                    jsonrpc: '2.0',
                    id,
                    result: { content, isError: res && res.ok === false }
                };
            } catch (err) {
                const errPayload = { ok: false, error: err.message };
                if (obs && obs.onToolEnd) {
                    try { obs.onToolEnd(callId, toolName, toolArgs, errPayload); } catch (_) {}
                }
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        content: [{ type: 'text', text: JSON.stringify(errPayload) }],
                        isError: true
                    }
                };
            }
        }

        return {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Method not found: ${method}` }
        };
    }

    start(port = 48912) {
        return new Promise((resolve, reject) => {
            if (this.running && this.port === port) return resolve({ port: this.port, url: this.getUrl() });
            this.stop().then(() => {
                this.port = Number(port) || 48912;
                this.server = http.createServer((req, res) => {
                    res.setHeader('Access-Control-Allow-Origin', '*');
                    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
                    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id');

                    if (req.method === 'OPTIONS') {
                        res.writeHead(204);
                        return res.end();
                    }

                    if (req.method === 'GET' && req.url === '/health') {
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        return res.end(JSON.stringify({ ok: true, name: 'openae-copilot', port: this.port, tools: TOOL_DEFINITIONS.length }));
                    }

                    if (req.method === 'POST' && (req.url === '/mcp' || req.url === '/')) {
                        let body = '';
                        req.on('data', chunk => { body += chunk; });
                        req.on('end', async () => {
                            try {
                                const parsed = JSON.parse(body || '{}');
                                const reply = await this._handleJsonRpc(parsed);
                                if (!reply) {
                                    res.writeHead(202);
                                    return res.end();
                                }
                                res.writeHead(200, { 'Content-Type': 'application/json' });
                                res.end(JSON.stringify(reply));
                            } catch (err) {
                                res.writeHead(400, { 'Content-Type': 'application/json' });
                                res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }));
                            }
                        });
                        return;
                    }

                    res.writeHead(404, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ ok: false, error: 'Not found. Use POST /mcp or GET /health.' }));
                });

                this.server.on('error', (err) => {
                    this.running = false;
                    reject(err);
                });

                this.server.listen(this.port, '127.0.0.1', () => {
                    this.running = true;
                    resolve({ port: this.port, url: this.getUrl() });
                });
            });
        });
    }

    stop() {
        return new Promise((resolve) => {
            if (!this.server) {
                this.running = false;
                return resolve();
            }
            this.server.close(() => {
                this.server = null;
                this.running = false;
                resolve();
            });
        });
    }

    getUrl() {
        return `http://127.0.0.1:${this.port}/mcp`;
    }
}

module.exports = new LocalMCPServer();
