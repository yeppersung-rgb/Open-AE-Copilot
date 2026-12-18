/**
 * OpenAE Copilot — Automated Verification Suite
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

async function runTests() {
    let passed = 0;
    async function test(name, fn) {
        try {
            await fn();
            console.log(`  ✓ ${name}`);
            passed++;
        } catch (err) {
            console.error(`  ✕ ${name}`);
            console.error(`    ${err.message}`);
            process.exitCode = 1;
        }
    }

    console.log('Running OpenAE Copilot verification tests...\n');

    await test('CSXS/manifest.xml targets AE 2025+ ([25.0,99.0]) and valid entry HTMLs', () => {
        const xml = fs.readFileSync(path.join(ROOT, 'CSXS/manifest.xml'), 'utf8');
        assert(xml.includes('Host Name="AEFT" Version="[25.0,99.0]"'), 'Missing AEFT [25.0,99.0] host range');
        assert(xml.includes('./index.html'), 'Missing index.html entry');
        assert(xml.includes('./settings.html'), 'Missing settings.html entry');
        assert(fs.existsSync(path.join(ROOT, 'index.html')), 'index.html does not exist');
        assert(fs.existsSync(path.join(ROOT, 'settings.html')), 'settings.html does not exist');
    });

    await test('jsx/host.jsx & jsx/json2.jsx are strictly ES3-compatible (no let/const/arrow/template literals)', () => {
        for (const file of ['jsx/json2.jsx', 'jsx/host.jsx']) {
            const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
            // Strip block and line comments before checking syntax tokens
            const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
            assert(!/\blet\s+[a-zA-Z_$]/.test(stripped), `${file} contains ES6 'let'`);
            assert(!/\bconst\s+[a-zA-Z_$]/.test(stripped), `${file} contains ES6 'const'`);
            assert(!/=>/.test(stripped), `${file} contains ES6 arrow function '=>'`);
            assert(!/`/.test(stripped), `${file} contains ES6 template literal backtick`);
            // Ensure valid JS parse via new Function
            new Function(src);
        }
    });

    await test('settings.js loads defaults with all 8 AI providers & accurately checks CLI binary/auth status', () => {
        const {
            DEFAULT_SETTINGS,
            loadSettings,
            detectCliBinary,
            checkCliAuthStatus,
            installCliPackage,
            startCliLoginSession
        } = require('../src/core/settings');
        const providers = Object.keys(DEFAULT_SETTINGS.providers);
        for (const p of ['claude-cli', 'codex-cli', 'gemini-cli', 'openrouter', 'openai', 'anthropic', 'gemini', 'custom']) {
            assert(providers.includes(p), `Missing provider: ${p}`);
        }
        assert.strictEqual(typeof checkCliAuthStatus, 'function');
        assert.strictEqual(typeof installCliPackage, 'function');
        assert.strictEqual(typeof startCliLoginSession, 'function');

        // Verify Windows binary detection never picks extensionless POSIX shell scripts
        for (const cli of ['claude', 'codex', 'agy']) {
            const det = detectCliBinary(cli);
            if (det.installed && process.platform === 'win32') {
                assert(/\.(exe|cmd|bat)$/i.test(det.path), `Windows binary for ${cli} must end in .exe/.cmd/.bat, got: ${det.path}`);
            }
        }

        const geminiSt = checkCliAuthStatus('gemini-cli', 'agy');
        const claudeSt = checkCliAuthStatus('claude-cli', 'claude');
        const codexSt = checkCliAuthStatus('codex-cli', 'codex');
        console.log(`    [Live CLI Check] Gemini(agy): installed=${geminiSt.installed}, loggedIn=${geminiSt.loggedIn}, account="${geminiSt.account}"`);
        console.log(`    [Live CLI Check] Claude:      installed=${claudeSt.installed}, loggedIn=${claudeSt.loggedIn}, account="${claudeSt.account}"`);
        console.log(`    [Live CLI Check] Codex:       installed=${codexSt.installed}, loggedIn=${codexSt.loggedIn}, account="${codexSt.account}"`);

        assert('elevenLabsApiKey' in DEFAULT_SETTINGS.media);
        assert('pexelsApiKey' in DEFAULT_SETTINGS.media);
        assert('pixabayApiKey' in DEFAULT_SETTINGS.media);
        const loaded = loadSettings();
        assert.strictEqual(typeof loaded.mcp.port, 'number');
    });

    await test('models.js provides preset model lists for all 8 AI providers + Image Gen & live agy model fetching', async () => {
        const { getModelsForProvider, getImageModelsForProvider, fetchLiveModels } = require('../src/core/models');
        for (const p of ['claude-cli', 'codex-cli', 'gemini-cli', 'openrouter', 'openai', 'anthropic', 'gemini', 'custom']) {
            const list = getModelsForProvider(p);
            assert(Array.isArray(list) && list.length >= 4, `Expected >= 4 preset models for ${p}`);
        }
        assert(getImageModelsForProvider('openrouter').length >= 2);
        assert(getImageModelsForProvider('openai').length >= 2);

        const { checkCliAuthStatus } = require('../src/core/settings');
        const agySt = checkCliAuthStatus('gemini-cli', 'agy');
        if (agySt.installed && agySt.loggedIn) {
            const liveAgy = await fetchLiveModels('gemini-cli', { binaryPath: 'agy' });
            console.log(`    [Live Models] Fetched ${liveAgy.length} models from agy CLI`);
            assert(liveAgy.length >= 5);
        }
    });

    await test('attachments.js processes text, image, clipboard blobs, and binary AE assets cleanly', async () => {
        const os = require('os');
        const { createAttachmentFromInput, buildAttachmentsTextContext } = require('../src/core/attachments');

        // 1. Local text/script file (.jsx)
        const hostJsxPath = path.join(ROOT, 'jsx/json2.jsx');
        const txtAtt = await createAttachmentFromInput(hostJsxPath);
        assert.strictEqual(txtAtt.name, 'json2.jsx');
        assert(txtAtt.textContent && txtAtt.textContent.includes('JSON.stringify'));

        // 2. Simulated pasted clipboard image blob (no native .path)
        const png1x1 = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            'base64'
        );
        const fakeClipboardFile = {
            name: 'clipboard_test.png',
            type: 'image/png',
            async arrayBuffer() { return png1x1; }
        };
        const imgAtt = await createAttachmentFromInput(fakeClipboardFile);
        assert.strictEqual(imgAtt.isVisionImage, true);
        assert(imgAtt.base64 && imgAtt.previewDataUrl.startsWith('data:image/png;base64,'));
        assert(fs.existsSync(imgAtt.filePath), 'Staged clipboard image file must exist on disk');

        // 3. Simulated binary AE preset (.ffx)
        const tmpFfx = path.join(os.tmpdir(), `test_preset_${Date.now()}.ffx`);
        fs.writeFileSync(tmpFfx, Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x01, 0x02, 0x00]));
        const binAtt = await createAttachmentFromInput(tmpFfx);
        assert.strictEqual(binAtt.textContent, null);
        assert.strictEqual(binAtt.ext, '.ffx');
        try { fs.unlinkSync(tmpFfx); } catch (_) {}
        try { fs.unlinkSync(imgAtt.filePath); } catch (_) {}

        const ctx = buildAttachmentsTextContext([txtAtt, imgAtt, binAtt]);
        assert(ctx.includes('<reference_file'));
        assert(ctx.includes('import_local_file'));
        assert(ctx.includes('applyPreset'));
    });

    await test('chatStore persists per-project chat + CLI sessions; providers expose session resume API', () => {
        const { loadChat, saveChat, clearChat } = require('../src/core/chatStore');
        const providers = require('../src/core/providers');
        const proj = `D:/__openae_test__/proj_${Date.now()}.aep`;
        assert.strictEqual(loadChat(proj), null);
        const att = { id: 'a1', name: 'x.mp4', filePath: 'C:/x.mp4', size: 10, sizeLabel: '10 B', mimeType: 'video/mp4', base64: 'AAAA', previewDataUrl: 'data:...' };
        assert(saveChat(proj, {
            history: [{ role: 'user', content: 'hi', attachments: [att] }, { role: 'assistant', content: 'yo' }],
            uiLog: [
                { kind: 'user', text: 'hi', attachments: [att] },
                { kind: 'tool', name: 'preview_frames', args: { a: 1 }, ok: true, summary: '6 frames' },
                { kind: 'assistant', text: 'yo' }
            ],
            cliSessions: { 'gemini-cli': { id: 'conv-1', model: '' } }
        }));
        const back = loadChat(proj);
        assert.strictEqual(back.uiLog.length, 3);
        assert.strictEqual(back.history[0].attachments[0].base64, undefined, 'base64 must not be persisted');
        providers.setCliSessions(back.cliSessions);
        assert.strictEqual(providers.getCliSessions()['gemini-cli'].id, 'conv-1');
        providers.resetCliSessions();
        assert.deepStrictEqual(providers.getCliSessions(), {});
        clearChat(proj);
        assert.strictEqual(loadChat(proj), null);
    });

    await test('host.jsx has rollback/recoveryId, #n path indexing, expression scan, preview range + view restore', () => {
        const src = fs.readFileSync(path.join(ROOT, 'jsx/host.jsx'), 'utf8');
        for (const needle of ['executeCommand(16)', 'recoveryId', 'pathSeg(', 'splitPathSeg', 'collectExpressionErrors', 'opts.range', '__openaeViewSnapshot']) {
            assert(src.includes(needle), `host.jsx missing: ${needle}`);
        }
    });

    await test('tools.js exports 26 valid tool schemas (including import_local_file)', () => {
        const { TOOL_DEFINITIONS } = require('../src/core/tools');
        assert.strictEqual(TOOL_DEFINITIONS.length, 26, `Expected 26 tools, got ${TOOL_DEFINITIONS.length}`);
        assert(TOOL_DEFINITIONS.some(t => t.name === 'import_local_file'), 'Missing import_local_file tool');
        for (const t of TOOL_DEFINITIONS) {
            assert(t.name && typeof t.name === 'string');
            assert(t.description && typeof t.description === 'string');
            assert(t.inputSchema && t.inputSchema.type === 'object');
        }
    });

    await test('mcpServer.js serves /health, initialize, tools/list, and tools/call over HTTP', async () => {
        const mcpServer = require('../src/core/mcpServer');
        const testPort = 49123;
        await mcpServer.start(testPort);
        try {
            const health = await fetch(`http://127.0.0.1:${testPort}/health`).then(r => r.json());
            assert.strictEqual(health.ok, true);
            assert.strictEqual(health.tools, 26);

            const initResp = await fetch(`http://127.0.0.1:${testPort}/mcp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
            }).then(r => r.json());
            assert.strictEqual(initResp.result.serverInfo.name, 'openae-copilot');

            const listResp = await fetch(`http://127.0.0.1:${testPort}/mcp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
            }).then(r => r.json());
            assert.strictEqual(listResp.result.tools.length, 26);

            const observed = [];
            mcpServer.setToolObserver({
                onToolStart: (id, name) => observed.push(`start:${name}:${Boolean(id)}`),
                onToolEnd: (id, name, _args, res) => observed.push(`end:${name}:${res.ok}`)
            });

            const presetResp = await fetch(`http://127.0.0.1:${testPort}/mcp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 3,
                    method: 'tools/call',
                    params: { name: 'presets', arguments: { action: 'list' } }
                })
            }).then(r => r.json());
            mcpServer.setToolObserver(null);
            assert.deepStrictEqual(observed, ['start:presets:true', 'end:presets:true']);
            const parsed = JSON.parse(presetResp.result.content[0].text);
            assert.strictEqual(parsed.ok, true);
            assert(parsed.presets.length >= 6);
        } finally {
            await mcpServer.stop();
        }
    });

    console.log(`\nCompleted: ${passed} passed.`);
}

runTests();
