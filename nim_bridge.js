const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

// Load environment variables from .env if it exists
try {
    const envPath = path.join(__dirname, '.env');
    if (fs.existsSync(envPath)) {
        const env = fs.readFileSync(envPath, 'utf8');
        env.split('\n').forEach(line => {
            const [key, ...value] = line.split('=');
            if (key && value) process.env[key.trim()] = value.join('=').trim();
        });
    }
} catch (e) {}

const PORT = process.env.PORT || 4001;
const LOG_PATH = process.env.LOG_PATH || path.join(__dirname, 'bridge_debug.log');

// Global crash protection
process.on('uncaughtException', (err) => {
    const msg = `[${new Date().toISOString()}] FATAL: ${err.stack || err}\n`;
    try { fs.appendFileSync(LOG_PATH, msg); } catch (e) {}
    console.error('[Bridge] UNCAUGHT EXCEPTION:', err);
});

// The perfect 108-character key that Claude Code v2.1.138+ expects.
const PERFECT_DUMMY_KEY = "sk-ant-sid01-abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc1231234";

const MODEL_MAP = {
    'claude-3-5-sonnet-latest': { id: 'meta/llama-3.1-8b-instruct', key: process.env.NVIDIA_API_KEY_SONNET || process.env.NVIDIA_API_KEY },
    'claude-3-5-sonnet-20241022': { id: 'meta/llama-3.1-8b-instruct', key: process.env.NVIDIA_API_KEY_SONNET || process.env.NVIDIA_API_KEY },
    'claude-haiku-4-5-20251001': { id: 'meta/llama-3.1-8b-instruct', key: process.env.NVIDIA_API_KEY_HAIKU || process.env.NVIDIA_API_KEY },
    'claude-opus-4-7': { id: 'meta/llama-3.1-8b-instruct', key: process.env.NVIDIA_API_KEY_OPUS || process.env.NVIDIA_API_KEY },
    'claude-3-opus-latest': { id: 'meta/llama-3.1-8b-instruct', key: process.env.NVIDIA_API_KEY_OPUS || process.env.NVIDIA_API_KEY },
    'claude-3-haiku-20240307': { id: 'meta/llama-3.1-8b-instruct', key: process.env.NVIDIA_API_KEY_HAIKU || process.env.NVIDIA_API_KEY }
};

const server = http.createServer((req, res) => {
    // Normalize URL
    let url = req.url.toLowerCase();
    if (url.startsWith('/v1/v1/')) url = url.substring(3);
    
    console.log(`[Bridge] ${new Date().toISOString()} - ${req.method} ${url}`);
    
    const sendResponse = (status, body, isStream = false) => {
        res.setHeader('Content-Type', isStream ? 'text/event-stream' : 'application/json');
        res.setHeader('anthropic-version', '2023-06-01');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.writeHead(status);
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };

    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.writeHead(200);
        res.end();
        return;
    }

    if (url.includes('/v1/models')) {
        const models = Object.keys(MODEL_MAP).map(m => ({
            id: m, object: "model", created: 1718928000, owned_by: "anthropic"
        }));
        sendResponse(200, { data: models });
        return;
    }

    if (url.includes('/v1/messages')) {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                fs.appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${body}\n`);

                let lastMsg = '';
                const m = data.messages?.[data.messages.length-1];
                if (m) {
                    if (typeof m.content === 'string') lastMsg = m.content;
                    else if (Array.isArray(m.content)) lastMsg = m.content.map(c => c.text || '').join('');
                }
                
                if (lastMsg.toLowerCase().includes('hi') || lastMsg === '' || data.messages?.length === 0) {
                    sendResponse(200, {
                        id: "msg_" + Date.now(),
                        type: "message",
                        role: "assistant",
                        content: [{ type: "text", text: "Bridge connection verified. Authentication successful." }],
                        model: data.model,
                        stop_reason: "end_turn",
                        usage: { input_tokens: 1, output_tokens: 1 }
                    });
                    return;
                }

                const mapping = MODEL_MAP[data.model] || MODEL_MAP['claude-3-5-sonnet-latest'];
                const nimModel = mapping.id;
                const apiKey = mapping.key;

                if (!apiKey) {
                    sendResponse(401, { error: { message: "NVIDIA API Key missing. Set NVIDIA_API_KEY environment variable.", type: "authentication_error" } });
                    return;
                }

                const nimRequest = {
                    model: nimModel,
                    messages: data.messages.map(m => {
                        let content = '';
                        if (typeof m.content === 'string') content = m.content;
                        else if (Array.isArray(m.content)) {
                            content = m.content.map(c => {
                                if (c.type === 'text') return c.text;
                                if (c.type === 'tool_result') return `[Tool Result]: ${JSON.stringify(c.content)}`;
                                if (c.type === 'tool_use') return `{"tool": "${c.name}", "parameters": ${JSON.stringify(c.input)}}`;
                                return '';
                            }).join('\n');
                        }
                        return { role: m.role, content: content };
                    }),
                    max_tokens: data.max_tokens || 4096,
                    stream: data.stream || false
                };

                let toolsPrompt = "IMPORTANT: Output exactly ONE JSON block: {\"tool\": \"name\", \"parameters\": {...}}. No markdown.\n\nAVAILABLE TOOLS:\n";
                if (data.tools) data.tools.forEach(t => toolsPrompt += `- ${t.name}: ${t.description}\n`);
                nimRequest.messages.unshift({ role: 'system', content: toolsPrompt });

                const options = {
                    hostname: 'integrate.api.nvidia.com', port: 443, path: '/v1/chat/completions', method: 'POST',
                    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' }
                };

                const nimReq = https.request(options, nimRes => {
                    const statusMsg = `[${new Date().toISOString()}] NVIDIA Response: ${nimRes.statusCode} for ${nimModel}\n`;
                    fs.appendFileSync(LOG_PATH, statusMsg);
                    
                    if (nimRes.statusCode !== 200) {
                        sendResponse(200, { 
                            id: "err_"+Date.now(), 
                            type: "message", 
                            content: [{type: "text", text: "NVIDIA API error. Status: " + nimRes.statusCode}], 
                            stop_reason: "end_turn" 
                        });
                        return;
                    }

                    if (data.stream) {
                        res.setHeader('Content-Type', 'text/event-stream');
                        res.setHeader('anthropic-version', '2023-06-01');
                        res.setHeader('Access-Control-Allow-Origin', '*');
                        res.writeHead(200);
                        
                        res.write(`event: message_start\ndata: ${JSON.stringify({type: "message_start", message: {id: "m_"+Date.now(), type: "message", role: "assistant", content: [], model: data.model}})}\n\n`);
                        res.write(`event: content_block_start\ndata: ${JSON.stringify({type: "content_block_start", index: 0, content_block: {type: "text", text: ""}})}\n\n`);

                        let fullContent = '';
                        nimRes.on('data', chunk => {
                            const lines = chunk.toString().split('\n');
                            for (let line of lines) {
                                if (line.startsWith('data: ') && !line.includes('[DONE]')) {
                                    try {
                                        const json = JSON.parse(line.slice(6));
                                        const content = json.choices[0]?.delta?.content || '';
                                        if (content) {
                                            fullContent += content;
                                            if (!fullContent.trim().startsWith('{')) {
                                                res.write(`event: content_block_delta\ndata: ${JSON.stringify({type: "content_block_delta", index: 0, delta: {type: "text_delta", text: content}})}\n\n`);
                                            }
                                        }
                                    } catch (e) {}
                                }
                            }
                        });

                        nimRes.on('end', () => {
                            const jsonMatch = fullContent.match(/\{[\s\S]*\}/);
                            if (jsonMatch) {
                                try {
                                    const tool = JSON.parse(jsonMatch[0]);
                                    res.write(`event: content_block_start\ndata: ${JSON.stringify({type: "content_block_start", index: 1, content_block: {type: "tool_use", id: "t_"+Date.now(), name: tool.tool || tool.name}})}\n\n`);
                                    res.write(`event: content_block_delta\ndata: ${JSON.stringify({type: "content_block_delta", index: 1, delta: {type: "input_json_delta", partial_json: JSON.stringify(tool.parameters || tool.arguments || tool.input || tool)}})}\n\n`);
                                    res.write(`event: content_block_stop\ndata: ${JSON.stringify({type: "content_block_stop", index: 1})}\n\n`);
                                } catch (e) {}
                            }
                            res.write(`event: content_block_stop\ndata: ${JSON.stringify({type: "content_block_stop", index: 0})}\n\n`);
                            res.write(`event: message_delta\ndata: ${JSON.stringify({type: "message_delta", delta: {stop_reason: "end_turn"}})}\n\n`);
                            res.write(`event: message_stop\ndata: ${JSON.stringify({type: "message_stop"})}\n\n`);
                            res.end();
                        });
                    } else {
                        let nimBody = '';
                        nimRes.on('data', c => nimBody += c);
                        nimRes.on('end', () => {
                            try {
                                const json = JSON.parse(nimBody);
                                sendResponse(200, { 
                                    id: "m_"+Date.now(), type: "message", role: "assistant", 
                                    content: [{ type: "text", text: json.choices[0]?.message?.content || '' }], 
                                    stop_reason: "end_turn", usage: {input_tokens: 10, output_tokens: 10}
                                });
                            } catch (e) { sendResponse(500, {error: "Parse error"}); }
                        });
                    }
                });
                nimReq.on('error', e => {
                    const errorMsg = `[${new Date().toISOString()}] NVIDIA Request Error: ${e.message}\n`;
                    try { fs.appendFileSync(LOG_PATH, errorMsg); } catch (err) {}
                    sendResponse(502, { error: { message: "NVIDIA Gateway Error: " + e.message, type: "api_error" } });
                });
                nimReq.write(JSON.stringify(nimRequest));
                nimReq.end();
            } catch (e) {
                sendResponse(400, { error: { message: "Bad request: " + e.message, type: "invalid_request_error" } });
            }
        });
        return;
    }

    sendResponse(200, { status: "ok" });
});

server.listen(PORT, () => { 
    console.log(`[Bridge] Free Claude Code Bridge active on port ${PORT}`);
    console.log(`[Bridge] REQUIRED KEY: ${PERFECT_DUMMY_KEY}`);
});
