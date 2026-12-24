/**
 * OpenAE Copilot — Multi-Provider AI Agent Engine (Live Streaming + Visual Self-Critique)
 * Supports:
 *   Account Login (Zero API Key, Real-time NDJSON Streaming + Live MCP Event Bus):
 *     1. Claude Account        -> Claude Code CLI (`claude --output-format stream-json`)
 *     2. OpenAI Account        -> OpenAI Codex CLI (`codex exec --json`)
 *     3. Google Gemini Account -> Google Antigravity CLI (`agy --output-format stream-json`)
 *   API Key Providers:
 *     4. OpenRouter API
 *     5. OpenAI API
 *     6. Anthropic Claude API
 *     7. Google Gemini API
 *     8. Custom OpenAI-Compatible API
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { TOOL_DEFINITIONS, FRAMES_OUTPUT_DIR, executeTool } = require('./tools');
const { checkCliAuthStatus, runCliSync, saveSettings, spawnCli } = require('./settings');
const { readCodexLocalModels } = require('./models');
const { buildAttachmentsTextContext, STAGING_DIR } = require('./attachments');
const mcpServer = require('./mcpServer');

const MAX_AGENT_STEPS = 18;
const codexExecFlagsCache = new Map();

function detectCodexExecApprovalFlags(binPath) {
    if (codexExecFlagsCache.has(binPath)) return [...codexExecFlagsCache.get(binPath)];
    const res = runCliSync(binPath, ['exec', '--help'], 5000);
    const helpTxt = `${res.stdout || ''}\n${res.stderr || ''}`;
    let flags;
    if (helpTxt.includes('--dangerously-bypass-approvals-and-sandbox')) {
        flags = ['--dangerously-bypass-approvals-and-sandbox'];
    } else if (helpTxt.includes('--approve-for-me')) {
        flags = ['-s', 'workspace-write', '--approve-for-me'];
    } else if (helpTxt.includes('--full-auto')) {
        flags = ['--full-auto'];
    } else {
        flags = ['-s', 'workspace-write'];
    }
    codexExecFlagsCache.set(binPath, flags);
    return [...flags];
}

const MCP_CHEATSHEET = [
    'FAST MCP TOOL CHEAT-SHEET (ServerName: "openae-copilot" — call directly without reading schema files first!):',
    '- project_overview({}) -> activeComp, compositions, footage, folders, PLUS `thirdPartyPluginCategories` and `notableProPlugins` (e.g. Optical Flares, Deep Glow, Sapphire, Trapcode, Magic Bullet)',
    '- list_layers({ compId?, offset?, limit? }) -> layers with index, name, type, effects, timing',
    '- preview_frames({ compId?, sourcePath?, count?, times?, range?, maxWidth? }) -> renders 6-8 frame Contact Sheet JPEG of active comp OR local video file (sourcePath); `range: [startSec, endSec]` zooms into a short window (e.g. a 0.6s flash) with dense frames; returns contactSheetPath on disk — view/read contactSheetPath to visually inspect frames!',
    '- list_effects({ query?, category?, limit? }) -> relevance-ranked search across all installed AE & third-party plugins. Supports `|` for OR and spaces for AND (e.g. `query: "optical flare | lens flare | deep glow | s_lensflare"`).',
    '- get_properties({ compId?, query?, layerIds? }) / scan_property_tree({ layerId, path?, depth?, query?, offset?, limit? }) -> paths use matchName#n, e.g. "ADBE Effect Parade#1/VIDEOCOPILOT OpticalFlares#1"; for third-party plugins scope to ONE effect path, depth=1, limit 20-40, filter with query tokens ("brightness scale color"), page with offset',
    '- get_keyframes({ compId?, layerId?, path? }) / get_expressions({ compId?, layerIds? })',
    '- run_extendscript({ code, undoName? }) -> execute ES3 ExtendScript in 1 Undo group; returns result, diagnostics, diff, expressionErrors. On failure ALL changes are auto-rolled back and you get a `recoveryId`: call run_extendscript({ recoveryId, edits: [{ oldText, newText }] }) with exact unique snippets to patch it - NEVER resend the whole script.',
    '- create_rig({ name?, compId?, layerId?, controls: [{ name, type: "slider"|"color"|"checkbox"|"point"|"angle", value? }] })',
    '- import_local_file({ filePath, compId?, addToComp? }) -> import local image/video/audio/PSD/AEP',
    '- presets({ action: "list"|"apply", presetId?, text?, startTime?, duration? })',
    '- reframe_layer({ layerId, subjectX?, subjectY?, zoom? }) / stock_media / transcribe_audio / generate_image'
].join('\n');

function buildSystemPrompt(settings, isCli = false) {
    const langHint = settings.general.language === 'zh'
        ? 'Respond in Simplified Chinese unless the user writes in another language.'
        : 'Respond in English unless the user writes in another language.';
    const extra = settings.general.customInstructions
        ? `\n\nUser Custom Instructions:\n${settings.general.customInstructions}`
        : '';

    return [
        'You are OpenAE Copilot, a senior Adobe After Effects (2025–2027+) VFX, lookdev, and motion design agent running live inside After Effects.',
        '',
        'WORKFLOW & VISUAL SELF-CRITIQUE STANDARD:',
        '1. INSPECT FIRST: Call `project_overview` (notice `notableProPlugins` and `thirdPartyPluginCategories`!), `list_layers`, and `preview_frames` on the active comp. If the user attached a reference video or image, inspect its `storyboardImagePath` (or call `preview_frames({ sourcePath })`) — NEVER read raw binary `.mp4`/`.mov` bytes!',
        '2. PREFER INSTALLED PRO THIRD-PARTY PLUGINS FIRST: You are working in a professional VFX artist\'s After Effects! Whenever the user requests cinematic VFX (optical lens flares, light leaks, realistic glow, particles, 3D, chromatic aberration, film grain, motion blur, distortion), ALWAYS check `notableProPlugins` and call `list_effects` (using `|` OR-queries like `"optical flare | lens flare | deep glow | optical glow | s_lensflare | s_glow"`). If a dedicated pro plugin is installed (such as Video Copilot **Optical Flares** `VIDEOCOPILOT OpticalFlares`, **Deep Glow**, **Red Giant Optical Glow**, **Sapphire S_LensFlare / S_Glow**, **Trapcode Particular / Shine / Starglow**, **Saber**, **Magic Bullet Looks**, **Element 3D**, etc.), **USE THAT PRO PLUGIN** instead of faking the look with crude basic shape ellipses and built-in Gaussian Blur! Only build native `ADBE` procedural fallbacks when no suitable pro plugin is installed.',
        '3. INSPECT THIRD-PARTY EFFECT PARAMS BEFORE SETTING THEM: After adding a third-party plugin effect (like `Optical Flares` or `Deep Glow`), inspect its property tree via `scan_property_tree` (or enumerate `fx.numProperties` in ExtendScript) so you set exact property names/indices (e.g., Render Mode = On Transparent, Brightness, Scale, Color, Position XY) with zero errors.',
        '4. BUILD CLEANLY & EXPOSE CONTROLS: Put VFX overlays on clean dedicated layers/precomps blended with `BlendingMode.SCREEN` or `BlendingMode.ADD`, and wire key artist parameters to a Control Rig (`create_rig`) so the user can fine-tune intensity, color, position, and opacity.',
        '5. VERIFY & REFINE VISUALLY: After running ExtendScript, ALWAYS call `preview_frames` on the active comp, inspect the Contact Sheet against the reference, and refine brightness/color/softness/timing if needed!',
        '',
        'CRITICAL EXTENDSCRIPT RULES:',
        '- After Effects ExtendScript is strictly ES3! NEVER use `let`, `const`, arrow functions (`=>`), template literals (`` ` ``), destructuring, or `.map`/`.filter`/`.forEach`.',
        '- Always use `var`, `function () {}`, and standard `for (var i = 0; ...)` loops.',
        '- Always use exact AE `matchName`s when calling `addProperty(...)` (e.g. `"ADBE Gaussian Blur 2"`, `"ADBE Glo2"`, `"ADBE Ramp"`, `"ADBE CurvesCustom"`, `"ADBE Fill"`, `"ADBE Vector Shape - Ellipse"`, `"ADBE Vector Graphic - Fill"`).',
        '- Guard optional effect property calls with helper functions + `try/catch`, and keep scripts concise/modular (under ~180 lines per call) so partial failures are easy to diagnose and fix.',
        '- Never pass a 3D array to a 2D property (or vice versa), and note that `SolidLayer` / `ShapeLayer` `ADBE Color` properties expect `[r, g, b]` or `[r, g, b, a]` in `0..1` range (not `0..255`).',
        '- If run_extendscript fails, the project is already rolled back: patch it with `recoveryId` + `edits` (exact unique oldText snippets). If it succeeds but returns `expressionErrors`, fix those expressions immediately (usually a wrong effect/control name).',
        '- For fast flashes/short effects, call `preview_frames` with `range: [start, end]` to inspect that window densely instead of the whole comp.',
        isCli ? `\n${MCP_CHEATSHEET}` : '',
        langHint,
        extra
    ].filter(Boolean).join('\n');
}

let _directCallSeq = 0;
async function runToolWithGuard(name, args, settings, callbacks) {
    if (name === 'run_extendscript' && settings.general.securityMode === 'confirm_scripts' && callbacks.confirmScript) {
        const approved = await callbacks.confirmScript(args.code || '');
        if (!approved) {
            return { ok: false, error: 'User declined to execute this ExtendScript.' };
        }
    }
    const callId = `direct_${++_directCallSeq}`;
    if (callbacks.onToolStart) callbacks.onToolStart(callId, name, args);
    const result = await executeTool(name, args);
    if (callbacks.onToolEnd) callbacks.onToolEnd(callId, name, args, result);
    return result;
}

// ---------------------------------------------------------------------------
// 1. OpenAI / OpenRouter / Custom OpenAI-Compatible Adapter
// ---------------------------------------------------------------------------
async function runOpenAICompatible(providerId, providerCfg, settings, history, callbacks, signal) {
    const baseUrl = (providerCfg.baseUrl || '').replace(/\/+$/, '');
    const apiKey = providerCfg.apiKey || '';
    const model = providerCfg.model;

    if (!baseUrl) throw new Error(`请先在设置中配置 ${providerId} 的 Base URL。`);
    if (!apiKey && providerId !== 'custom') {
        throw new Error(`请先在「设置 -> API Key 接口」中配置 ${providerId.toUpperCase()} 的 API Key，或切换到「账号免 API 登录」引擎。`);
    }

    const tools = TOOL_DEFINITIONS.map(t => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.inputSchema }
    }));

    const messages = [
        { role: 'system', content: buildSystemPrompt(settings, false) },
        ...history.map(m => {
            if (m.role !== 'user' || !Array.isArray(m.attachments) || m.attachments.length === 0) {
                return { role: m.role, content: m.content };
            }
            const fullText = `${m.content || ''}${buildAttachmentsTextContext(m.attachments)}`;
            const visionImgs = m.attachments.filter(a => a.isVisionImage && a.base64);
            if (visionImgs.length === 0) return { role: 'user', content: fullText };
            return {
                role: 'user',
                content: [
                    { type: 'text', text: fullText },
                    ...visionImgs.map(img => ({
                        type: 'image_url',
                        image_url: { url: `data:${img.visionMimeType || img.mimeType};base64,${img.base64}` }
                    }))
                ]
            };
        })
    ];

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (providerId === 'openrouter') {
        headers['HTTP-Referer'] = 'https://github.com/openae-copilot';
        headers['X-Title'] = 'OpenAE Copilot';
    }

    let finalReply = '';
    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
        const resp = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            signal,
            body: JSON.stringify({ model, messages, tools, tool_choice: 'auto' })
        });
        const data = await resp.json();
        if (!resp.ok) {
            throw new Error(data.error?.message || `HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 300)}`);
        }

        const msg = data.choices?.[0]?.message;
        if (!msg) throw new Error('Empty response from model.');
        messages.push(msg);

        if (msg.content) {
            finalReply = msg.content;
            if (callbacks.onTextBlock) callbacks.onTextBlock(`api_${step}`, msg.content);
        }

        if (!msg.tool_calls || msg.tool_calls.length === 0) {
            return finalReply;
        }

        const pendingImages = [];
        for (const tc of msg.tool_calls) {
            let parsedArgs = {};
            try { parsedArgs = JSON.parse(tc.function.arguments || '{}'); } catch (_) {}
            const res = await runToolWithGuard(tc.function.name, parsedArgs, settings, callbacks);
            const cleanRes = { ...res };
            if (cleanRes._image) {
                pendingImages.push(cleanRes._image);
                delete cleanRes._image;
            }
            messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify(cleanRes)
            });
        }

        if (pendingImages.length > 0) {
            messages.push({
                role: 'user',
                content: [
                    { type: 'text', text: 'Rendered After Effects preview Contact Sheet from preview_frames:' },
                    ...pendingImages.map(img => ({
                        type: 'image_url',
                        image_url: { url: `data:${img.mimeType};base64,${img.base64}` }
                    }))
                ]
            });
        }
    }
    return finalReply || '已达到单轮最大工具调用步数上限，请继续发送指令。';
}

// ---------------------------------------------------------------------------
// 2. Anthropic Claude Messages API Adapter
// ---------------------------------------------------------------------------
async function runAnthropic(providerCfg, settings, history, callbacks, signal) {
    const baseUrl = (providerCfg.baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    const apiKey = providerCfg.apiKey || '';
    if (!apiKey) throw new Error('请先在「设置 -> API Key 接口」中配置 Anthropic API Key，或切换到「Claude 账号（免 API）」。');

    const tools = TOOL_DEFINITIONS.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema
    }));

    const messages = history.map(m => {
        if (m.role !== 'user' || !Array.isArray(m.attachments) || m.attachments.length === 0) {
            return { role: m.role, content: m.content };
        }
        const blocks = [];
        for (const att of m.attachments) {
            if (att.isVisionImage && att.base64) {
                blocks.push({
                    type: 'image',
                    source: { type: 'base64', media_type: att.visionMimeType || att.mimeType, data: att.base64 }
                });
            } else if (att.isPdf && att.base64) {
                blocks.push({
                    type: 'document',
                    source: { type: 'base64', media_type: 'application/pdf', data: att.base64 }
                });
            }
        }
        blocks.push({
            type: 'text',
            text: `${m.content || ''}${buildAttachmentsTextContext(m.attachments)}`
        });
        return { role: 'user', content: blocks };
    });

    const systemPrompt = buildSystemPrompt(settings, false);
    let finalReply = '';

    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
        const resp = await fetch(`${baseUrl}/messages`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01'
            },
            signal,
            body: JSON.stringify({
                model: providerCfg.model || 'claude-sonnet-4-20250514',
                max_tokens: 4096,
                system: systemPrompt,
                tools,
                messages
            })
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error?.message || `Anthropic HTTP ${resp.status}`);

        const blocks = data.content || [];
        messages.push({ role: 'assistant', content: blocks });

        const stepText = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
        if (stepText) {
            finalReply = stepText;
            if (callbacks.onTextBlock) callbacks.onTextBlock(`anth_${step}`, stepText);
        }

        const toolUses = blocks.filter(b => b.type === 'tool_use');
        if (toolUses.length === 0) return finalReply;

        const toolResultBlocks = [];
        for (const tu of toolUses) {
            const res = await runToolWithGuard(tu.name, tu.input || {}, settings, callbacks);
            if (res && res._image) {
                const img = res._image;
                const clean = { ...res };
                delete clean._image;
                toolResultBlocks.push({
                    type: 'tool_result',
                    tool_use_id: tu.id,
                    content: [
                        { type: 'text', text: JSON.stringify(clean) },
                        { type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.base64 } }
                    ]
                });
            } else {
                toolResultBlocks.push({
                    type: 'tool_result',
                    tool_use_id: tu.id,
                    content: JSON.stringify(res)
                });
            }
        }
        messages.push({ role: 'user', content: toolResultBlocks });
    }
    return finalReply || '已达到单轮最大工具调用步数上限，请继续发送指令。';
}

// ---------------------------------------------------------------------------
// 3. Google Gemini API Adapter
// ---------------------------------------------------------------------------
async function runGemini(providerCfg, settings, history, callbacks, signal) {
    const baseUrl = (providerCfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const apiKey = providerCfg.apiKey || '';
    if (!apiKey) throw new Error('请先在「设置 -> API Key 接口」中配置 Google Gemini API Key，或切换到「Gemini 账号（免 API）」。');
    const model = providerCfg.model || 'gemini-2.5-pro';

    const functionDeclarations = TOOL_DEFINITIONS.map(t => ({
        name: t.name,
        description: t.description,
        parameters: t.inputSchema
    }));

    const contents = history.map(m => {
        if (m.role !== 'user' || !Array.isArray(m.attachments) || m.attachments.length === 0) {
            return {
                role: m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: String(m.content || '') }]
            };
        }
        const parts = [];
        for (const att of m.attachments) {
            if ((att.isVisionImage || att.isPdf) && att.base64) {
                parts.push({ inlineData: { mimeType: att.visionMimeType || att.mimeType, data: att.base64 } });
            }
        }
        parts.push({ text: `${m.content || ''}${buildAttachmentsTextContext(m.attachments)}` });
        return { role: 'user', parts };
    });

    let finalReply = '';
    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
        const resp = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: buildSystemPrompt(settings, false) }] },
                contents,
                tools: [{ functionDeclarations }]
            })
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error?.message || `Gemini HTTP ${resp.status}`);

        const parts = data.candidates?.[0]?.content?.parts || [];
        contents.push({ role: 'model', parts });

        const stepText = parts.filter(p => p.text).map(p => p.text).join('\n').trim();
        if (stepText) {
            finalReply = stepText;
            if (callbacks.onTextBlock) callbacks.onTextBlock(`gem_${step}`, stepText);
        }

        const fnCalls = parts.filter(p => p.functionCall);
        if (fnCalls.length === 0) return finalReply;

        const responseParts = [];
        for (const fc of fnCalls) {
            const { name, args } = fc.functionCall;
            const res = await runToolWithGuard(name, args || {}, settings, callbacks);
            const clean = { ...res };
            const img = clean._image;
            delete clean._image;
            responseParts.push({
                functionResponse: { name, response: clean }
            });
            if (img) {
                responseParts.push({
                    inlineData: { mimeType: img.mimeType, data: img.base64 }
                });
            }
        }
        contents.push({ role: 'user', parts: responseParts });
    }
    return finalReply || '已达到单轮最大工具调用步数上限，请继续发送指令。';
}

// ---------------------------------------------------------------------------
// 4. Local CLI Adapters with Real-Time NDJSON Streaming + Live MCP Event Bus!
// ---------------------------------------------------------------------------
function formatHistoryForCli(settings, history) {
    const recent = history.slice(-10);
    const transcript = recent.map(m => {
        const attText = (m.role === 'user' && Array.isArray(m.attachments) && m.attachments.length > 0)
            ? buildAttachmentsTextContext(m.attachments)
            : '';
        return `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content || ''}${attText}`;
    }).join('\n\n');
    return `${buildSystemPrompt(settings, true)}\n\nConversation:\n${transcript}`;
}

// CLI session resume: reuse the same CLI conversation across turns (prompt cache + remembered context)
const cliSessions = {};
const mcpRegistered = {};

function getCliSessions() { return JSON.parse(JSON.stringify(cliSessions)); }
function setCliSessions(obj) {
    for (const k of Object.keys(cliSessions)) delete cliSessions[k];
    if (obj && typeof obj === 'object') {
        for (const k of Object.keys(obj)) {
            if (obj[k] && obj[k].id) cliSessions[k] = { id: String(obj[k].id), model: String(obj[k].model || '') };
        }
    }
}
function resetCliSessions() { setCliSessions({}); }

function formatResumeTurnForCli(history) {
    const last = [...history].reverse().find(m => m.role === 'user') || {};
    const attText = Array.isArray(last.attachments) && last.attachments.length > 0
        ? buildAttachmentsTextContext(last.attachments)
        : '';
    return `${last.content || ''}${attText}\n\n(Continue in this same session: you already know the project, tools and earlier results. Re-inspect with preview_frames after changes.)`;
}

function runLocalCli(cliType, providerCfg, settings, history, callbacks, signal, forceFresh = false) {
    return new Promise((resolve, reject) => {
        if (!mcpServer.running) {
            return reject(new Error('使用账号免 API 模式需要先在「设置 -> 本地 MCP」中开启本地 MCP 服务。'));
        }

        const authStatus = checkCliAuthStatus(cliType, providerCfg.binaryPath);
        if (!authStatus.installed) {
            return reject(new Error(`尚未安装 ${cliType}，请打开右上角 ⚙ 设置 ->「账号免 API 登录」点击「一键安装」。`));
        }
        if (!authStatus.loggedIn) {
            return reject(new Error(`检测到 ${cliType} 尚未登录账号，请打开右上角 ⚙ 设置 ->「账号免 API 登录」点击「登录账号」。`));
        }

        const bin = authStatus.path;
        const mcpUrl = mcpServer.getUrl();
        const modelKey = providerCfg.model || '';
        const prior = (!forceFresh && cliSessions[cliType] && cliSessions[cliType].model === modelKey) ? cliSessions[cliType] : null;
        const resumeId = prior ? prior.id : '';
        const fullPrompt = resumeId ? formatResumeTurnForCli(history) : formatHistoryForCli(settings, history);
        const regKey = `${cliType}|${bin}|${mcpUrl}`;
        let newSessionId = '';

        if (!fs.existsSync(FRAMES_OUTPUT_DIR)) fs.mkdirSync(FRAMES_OUTPUT_DIR, { recursive: true });
        if (!fs.existsSync(STAGING_DIR)) fs.mkdirSync(STAGING_DIR, { recursive: true });

        const lastUserTurn = [...history].reverse().find(m => m.role === 'user') || {};
        const lastAttachments = Array.isArray(lastUserTurn.attachments) ? lastUserTurn.attachments : [];
        const attachDirs = [...new Set([
            FRAMES_OUTPUT_DIR,
            STAGING_DIR,
            ...lastAttachments.map(a => path.dirname(a.filePath)).filter(Boolean),
            ...lastAttachments.map(a => a.storyboardPath ? path.dirname(a.storyboardPath) : '').filter(Boolean)
        ])];
        const attachImages = lastAttachments
            .map(a => a.storyboardPath || (a.isVisionImage ? a.filePath : ''))
            .filter(p => p && fs.existsSync(p));

        const runTmpDir = path.join(os.tmpdir(), `openae-cli-${Date.now()}`);
        fs.mkdirSync(runTmpDir, { recursive: true });
        const mcpConfigPath = path.join(runTmpDir, 'mcp.json');
        const codexLastMsgPath = path.join(runTmpDir, 'codex-reply.txt');

        let args = [];
        let pipePromptViaStdin = false;

        if (cliType === 'claude-cli') {
            fs.writeFileSync(mcpConfigPath, JSON.stringify({
                mcpServers: { 'openae-copilot': { type: 'http', url: mcpUrl } }
            }, null, 2), 'utf8');
            args = [
                '-p',
                '--verbose',
                '--include-partial-messages',
                '--output-format', 'stream-json',
                '--mcp-config', mcpConfigPath,
                '--allowedTools', 'mcp__openae-copilot__*,Read'
            ];
            if (resumeId) args.push('--resume', resumeId);
            for (const dir of attachDirs) args.push('--add-dir', dir);
            if (providerCfg.model) args.push('--model', providerCfg.model);
            pipePromptViaStdin = true;
        } else if (cliType === 'codex-cli') {
            if (!mcpRegistered[regKey]) {
                runCliSync(bin, ['mcp', 'remove', 'openae-copilot'], 4000);
                runCliSync(bin, ['mcp', 'add', 'openae-copilot', '--url', mcpUrl], 5000);
                mcpRegistered[regKey] = true;
            }
            const codexFlags = detectCodexExecApprovalFlags(bin);
            // Global exec flags MUST appear before the `resume` subcommand in `codex exec`!
            args = ['exec', '--skip-git-repo-check', ...codexFlags, '-o', codexLastMsgPath];
            if (!resumeId) {
                for (const dir of attachDirs) args.push('--add-dir', dir);
            }
            for (const imgPath of attachImages) args.push('-i', imgPath);
            if (providerCfg.model) args.push('-m', providerCfg.model);
            if (resumeId) {
                args.push('resume', resumeId, '--json', '-');
            } else {
                args.push('--json', '-');
            }
            pipePromptViaStdin = true;
        } else if (cliType === 'gemini-cli') {
            if (!mcpRegistered[regKey]) {
                runCliSync(bin, ['mcp', 'add', 'openae-copilot', mcpUrl], 5000);
                mcpRegistered[regKey] = true;
            }
            args = [
                '--dangerously-skip-permissions',
                '--output-format', 'stream-json'
            ];
            if (resumeId) args.push('--conversation', resumeId);
            for (const dir of attachDirs) args.push('--add-dir', dir);
            if (providerCfg.model) args.push('--model', providerCfg.model);
            args.push('-p', fullPrompt);
        }

        // Hook live MCP tool events directly into the UI timeline!
        mcpServer.setToolObserver({
            onToolStart: (callId, toolName, toolArgs) => {
                if (callbacks.onToolStart) callbacks.onToolStart(callId, toolName, toolArgs);
            },
            onToolEnd: (callId, toolName, toolArgs, res) => {
                if (callbacks.onToolEnd) callbacks.onToolEnd(callId, toolName, toolArgs, res);
            },
            confirmScript: settings.general.securityMode === 'confirm_scripts' ? callbacks.confirmScript : null
        });

        const child = spawnCli(bin, args, {
            cwd: runTmpDir,
            stdio: [pipePromptViaStdin ? 'pipe' : 'ignore', 'pipe', 'pipe']
        });

        if (pipePromptViaStdin && child.stdin) {
            child.stdin.on('error', () => {});
            try {
                child.stdin.write(fullPrompt, 'utf8');
                child.stdin.end();
            } catch (_) {}
        }

        let lineBuf = '';
        let stderr = '';
        let accumulatedReply = '';
        let finalResultText = '';
        let claudeTurnIdx = 0;
        let codexMsgIdx = 0;

        const handleJsonEvent = (evt) => {
            if (!evt || typeof evt !== 'object') return;

            // Capture the CLI session id so the next turn can resume it
            if (cliType === 'gemini-cli' && evt.conversation_id) newSessionId = evt.conversation_id;
            if (cliType === 'gemini-cli' && evt.result && evt.result.conversation_id) newSessionId = evt.result.conversation_id;
            if (cliType === 'claude-cli' && evt.session_id) newSessionId = evt.session_id;
            if (cliType === 'codex-cli' && evt.type === 'thread.started' && evt.thread_id) newSessionId = evt.thread_id;

            // 1. Antigravity CLI (`agy --output-format stream-json`)
            if (cliType === 'gemini-cli') {
                if (evt.event === 'step_update' && evt.step_update) {
                    const su = evt.step_update;
                    if (su.step_type === 'agent_response' && su.text_delta) {
                        accumulatedReply += su.text_delta;
                        if (callbacks.onTextDelta) callbacks.onTextDelta(`agy_step_${su.step_index}`, su.text_delta);
                    } else if (su.step_type && su.step_type !== 'agent_response' && su.step_type !== 'user_input') {
                        // Show non-MCP internal CLI steps (e.g. view_file on contact sheet!)
                        const toolLabel = su.tool_name || su.step_type;
                        if (toolLabel && toolLabel !== 'call_mcp_tool' && su.state === 'ACTIVE' && callbacks.onCliStep) {
                            callbacks.onCliStep(`agy_internal_${su.step_index}`, toolLabel, su.summary || '');
                        }
                    }
                } else if (evt.event === 'result' && evt.result) {
                    if (evt.result.response) finalResultText = evt.result.response;
                }
                return;
            }

            // 2. Claude Code CLI (`claude --output-format stream-json --verbose --include-partial-messages`)
            if (cliType === 'claude-cli') {
                if (evt.type === 'stream_event' && evt.event) {
                    const se = evt.event;
                    if (se.type === 'message_start') claudeTurnIdx++;
                    if (se.type === 'content_block_delta' && se.delta?.type === 'text_delta' && se.delta.text) {
                        accumulatedReply += se.delta.text;
                        if (callbacks.onTextDelta) callbacks.onTextDelta(`claude_turn_${claudeTurnIdx}`, se.delta.text);
                    }
                } else if (evt.type === 'result' && typeof evt.result === 'string') {
                    finalResultText = evt.result;
                }
                return;
            }

            // 3. OpenAI Codex CLI (`codex exec --json`)
            if (cliType === 'codex-cli') {
                if (evt.type === 'error' && evt.message) {
                    stderr += `${evt.message}\n`;
                } else if (evt.type === 'turn.failed' && evt.error && evt.error.message) {
                    stderr += `${evt.error.message}\n`;
                } else if (evt.type === 'item.completed' && evt.item) {
                    if (evt.item.type === 'agent_message' && evt.item.text) {
                        codexMsgIdx++;
                        accumulatedReply = evt.item.text;
                        if (callbacks.onTextBlock) callbacks.onTextBlock(`codex_msg_${codexMsgIdx}`, evt.item.text);
                    }
                }
            }
        };

        const cleanup = () => {
            mcpServer.setToolObserver(null);
            try { fs.rmSync(runTmpDir, { recursive: true, force: true }); } catch (_) {}
        };

        if (signal) {
            signal.addEventListener('abort', () => {
                try { child.kill(); } catch (_) {}
            }, { once: true });
        }

        child.stdout.on('data', chunk => {
            lineBuf += chunk.toString();
            let nlIdx;
            while ((nlIdx = lineBuf.indexOf('\n')) !== -1) {
                const line = lineBuf.slice(0, nlIdx).trim();
                lineBuf = lineBuf.slice(nlIdx + 1);
                if (!line) continue;
                try {
                    handleJsonEvent(JSON.parse(line));
                } catch (_) {}
            }
        });

        child.stderr.on('data', d => { stderr += d.toString(); });
        child.on('error', err => {
            cleanup();
            reject(new Error(`启动 ${bin} 失败: ${err.message}`));
        });
        child.on('close', code => {
            if (lineBuf.trim()) {
                try { handleJsonEvent(JSON.parse(lineBuf.trim())); } catch (_) {}
            }
            if (cliType === 'codex-cli' && fs.existsSync(codexLastMsgPath)) {
                try {
                    const msgFromFile = fs.readFileSync(codexLastMsgPath, 'utf8').trim();
                    if (msgFromFile) finalResultText = msgFromFile;
                } catch (_) {}
            }
            cleanup();
            if (code !== 0 && !accumulatedReply && !finalResultText) {
                if (resumeId && !(signal && signal.aborted)) {
                    // Stale/expired CLI session: drop it and transparently retry with a fresh one
                    delete cliSessions[cliType];
                    return resolve(runLocalCli(cliType, providerCfg, settings, history, callbacks, signal, true));
                }
                const cleanErr = (stderr || '')
                    .split(/\r?\n/)
                    .filter(ln => !ln.includes('rmcp::transport::worker') && !ln.includes('Transport channel closed'))
                    .join('\n')
                    .trim() || (stderr || '').trim();
                return reject(new Error(`${cliType} 执行出错 (退出码 ${code}): ${cleanErr.slice(-450)}`));
            }
            if (newSessionId) {
                cliSessions[cliType] = { id: newSessionId, model: modelKey };
                if (callbacks.onSessionUpdate) callbacks.onSessionUpdate(getCliSessions());
            }
            resolve((finalResultText || accumulatedReply || '执行完成。').trim());
        });
    });
}

function getCodexFallbackModels(failedModel = '') {
    const seen = new Set(failedModel ? [failedModel] : []);
    const cands = [];
    try {
        for (const m of readCodexLocalModels()) {
            if (m.id && !seen.has(m.id)) {
                seen.add(m.id);
                cands.push(m.id);
            }
        }
    } catch (_) {}
    for (const mid of ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.6-luna', 'gpt-6.1-sol']) {
        if (!seen.has(mid)) {
            seen.add(mid);
            cands.push(mid);
        }
    }
    return cands.slice(0, 6);
}

async function runAgentTurn(settings, history, callbacks = {}, signal) {
    const providerId = settings.activeProvider || 'gemini-cli';
    const providerCfg = settings.providers[providerId] || {};

    if (providerId === 'openrouter' || providerId === 'openai' || providerId === 'custom') {
        return runOpenAICompatible(providerId, providerCfg, settings, history, callbacks, signal);
    }
    if (providerId === 'anthropic') {
        return runAnthropic(providerCfg, settings, history, callbacks, signal);
    }
    if (providerId === 'gemini') {
        return runGemini(providerCfg, settings, history, callbacks, signal);
    }
    if (providerId === 'claude-cli' || providerId === 'codex-cli' || providerId === 'gemini-cli') {
        try {
            return await runLocalCli(providerId, providerCfg, settings, history, callbacks, signal);
        } catch (err) {
            const msg = String(err && err.message || '');
            if (providerId === 'codex-cli' && (msg.includes('model_not_in_accessible_catalog') || msg.includes('model_not_found'))) {
                const mMatch = msg.match(/The '([^']+)' model is not supported/);
                const rejected = mMatch ? mMatch[1] : String(providerCfg.model || '').trim();
                let lastErr = err;
                for (const cand of getCodexFallbackModels(rejected)) {
                    if (signal && signal.aborted) throw err;
                    try {
                        delete cliSessions['codex-cli'];
                        const res = await runLocalCli(providerId, { ...providerCfg, model: cand }, settings, history, callbacks, signal, true);
                        try {
                            settings.providers['codex-cli'] = { ...providerCfg, model: cand };
                            saveSettings(settings);
                        } catch (_) {}
                        return res;
                    } catch (retryErr) {
                        lastErr = retryErr;
                        const rMsg = String(retryErr && retryErr.message || '');
                        if (!rMsg.includes('model_not_in_accessible_catalog') && !rMsg.includes('model_not_found')) {
                            throw retryErr;
                        }
                    }
                }
                throw lastErr;
            }
            throw err;
        }
    }
    throw new Error(`Unsupported provider: ${providerId}`);
}

async function testConnection(providerId, cfg) {
    if (providerId === 'claude-cli' || providerId === 'codex-cli' || providerId === 'gemini-cli') {
        const status = checkCliAuthStatus(providerId, cfg.binaryPath);
        if (!status.installed) return { ok: false, message: '未安装 CLI，请点击「一键安装」。' };
        if (!status.loggedIn) return { ok: false, message: `已安装 (${status.path})，尚未登录账号。` };
        return { ok: true, message: `已登录${status.account ? ` (${status.account})` : ''}` };
    }

    if (providerId === 'openrouter') {
        if (!cfg.apiKey) return { ok: false, message: '请输入 OpenRouter API Key' };
        const baseUrl = (cfg.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/auth/key`, {
            headers: { Authorization: `Bearer ${cfg.apiKey}` }
        });
        if (!resp.ok) return { ok: false, message: `OpenRouter Key 无效 (HTTP ${resp.status})` };
        return { ok: true, message: 'OpenRouter API Key 验证通过' };
    }

    if (providerId === 'openai') {
        if (!cfg.apiKey) return { ok: false, message: '请输入 OpenAI API Key' };
        const baseUrl = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/models`, {
            headers: { Authorization: `Bearer ${cfg.apiKey}` }
        });
        return resp.ok ? { ok: true, message: 'OpenAI API 连接成功' } : { ok: false, message: `OpenAI 连接失败 (HTTP ${resp.status})` };
    }

    if (providerId === 'anthropic') {
        if (!cfg.apiKey) return { ok: false, message: '请输入 Anthropic API Key' };
        const baseUrl = (cfg.baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/models`, {
            headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }
        });
        return resp.ok ? { ok: true, message: 'Anthropic API 连接成功' } : { ok: false, message: `Anthropic 连接失败 (HTTP ${resp.status})` };
    }

    if (providerId === 'gemini') {
        if (!cfg.apiKey) return { ok: false, message: '请输入 Google Gemini API Key' };
        const baseUrl = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/models?key=${encodeURIComponent(cfg.apiKey)}`);
        return resp.ok ? { ok: true, message: 'Google Gemini API 连接成功' } : { ok: false, message: `Gemini 连接失败 (HTTP ${resp.status})` };
    }

    if (providerId === 'custom') {
        const baseUrl = (cfg.baseUrl || '').replace(/\/+$/, '');
        if (!baseUrl) return { ok: false, message: '请输入自定义接口 Base URL' };
        const headers = { 'Content-Type': 'application/json' };
        if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
        const resp = await fetch(`${baseUrl}/models`, { headers });
        if (resp.ok) return { ok: true, message: '自定义兼容接口连接成功' };
        if (cfg.model) {
            const chatResp = await fetch(`${baseUrl}/chat/completions`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 })
            });
            if (chatResp.ok) return { ok: true, message: '自定义兼容接口对话测试成功' };
            return { ok: false, message: `连接失败 (HTTP ${chatResp.status})` };
        }
        return { ok: false, message: `连接失败 (HTTP ${resp.status})` };
    }

    return { ok: false, message: `未知接口类型: ${providerId}` };
}

async function testMediaApi(kind, apiKey) {
    const key = String(apiKey || '').trim();
    if (!key) return { ok: false, message: '请先输入 API Key' };

    if (kind === 'elevenlabs') {
        const resp = await fetch('https://api.elevenlabs.io/v1/user', {
            headers: { 'xi-api-key': key }
        });
        return resp.ok ? { ok: true, message: 'ElevenLabs API Key 验证通过' } : { ok: false, message: `ElevenLabs 验证失败 (HTTP ${resp.status})` };
    }
    if (kind === 'pexels') {
        const resp = await fetch('https://api.pexels.com/v1/curated?per_page=1', {
            headers: { Authorization: key }
        });
        return resp.ok ? { ok: true, message: 'Pexels API Key 验证通过' } : { ok: false, message: `Pexels 验证失败 (HTTP ${resp.status})` };
    }
    if (kind === 'pixabay') {
        const resp = await fetch(`https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=sky&per_page=3`);
        return resp.ok ? { ok: true, message: 'Pixabay API Key 验证通过' } : { ok: false, message: `Pixabay 验证失败 (HTTP ${resp.status})` };
    }
    return { ok: false, message: '未知媒体接口' };
}

module.exports = {
    runAgentTurn,
    getCliSessions,
    setCliSessions,
    resetCliSessions,
    testConnection,
    testMediaApi,
    buildSystemPrompt
};
