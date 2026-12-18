/**
 * OpenAE Copilot — Unified Tool Registry (24 Tools)
 * Shared by both the in-panel AI Agent loop and the built-in local MCP Server.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const cepBridge = require('../bridge/cepBridge');
const { loadSettings } = require('./settings');
const skills = require('./skills');

const CAPTION_PRESETS = [
    { id: 'caption.clean', name: 'Clean', description: 'Minimal boxless captions with soft drop shadow and subtle upward word rise.' },
    { id: 'caption.karaoke', name: 'Karaoke', description: 'Word-by-word gold highlight sweep across the line with bold outline.' },
    { id: 'caption.pop', name: 'Pop', description: 'Punchy scale-in pop animation with high-contrast stroke for short-form video.' },
    { id: 'caption.neon', name: 'Neon', description: 'Glowing cyan neon typography with AE Glow effect.' },
    { id: 'caption.rise', name: 'Rise', description: 'Smooth vertical fade-and-rise reveal ideal for interviews and explainers.' },
    { id: 'caption.typewriter', name: 'Typewriter', description: 'Crisp character-by-character typewriter reveal with hard edge.' }
];

const TOOL_DEFINITIONS = [
    {
        name: 'initialize_session',
        description: 'Start here in a new After Effects session. Returns live project overview, active composition info, and available local skills.',
        inputSchema: { type: 'object', properties: {}, required: [] }
    },
    {
        name: 'project_overview',
        description: 'Get a project-level summary: active composition, all compositions, footage items, and folders with IDs.',
        inputSchema: { type: 'object', properties: {}, required: [] }
    },
    {
        name: 'list_layers',
        description: 'List layers in a composition with state flags (type, enabled, locked, solo, 3D, parent, effects, timing). Defaults to active comp.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number', description: 'Optional composition item ID' },
                offset: { type: 'number', description: 'Pagination offset (default 0)' },
                limit: { type: 'number', description: 'Max layers to return (default 50)' }
            }
        }
    },
    {
        name: 'get_properties',
        description: 'Search properties across layers. Space-separated terms use AND logic; use | for OR logic.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number' },
                query: { type: 'string', description: 'Search query (e.g. "position | scale" or "glow radius")' },
                layerIds: { type: 'array', items: { type: 'number' } },
                limit: { type: 'number' }
            }
        }
    },
    {
        name: 'scan_property_tree',
        description: 'Incrementally inspect property trees of a layer. Paths use matchName#occurrence (e.g. "ADBE Effect Parade#1/VIDEOCOPILOT OpticalFlares#1") so duplicate effects are addressable. Start with a path to ONE effect, depth=1, limit 20-40; filter with query tokens (space = AND, | = OR, e.g. "brightness scale color"); page with offset.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number' },
                layerId: { type: 'number', description: '1-based layer index' },
                path: { type: 'string', description: 'Optional matchName#n path prefix' },
                depth: { type: 'number', description: 'Traversal depth (1-8, default 3)' },
                query: { type: 'string', description: 'Filter by name/matchName/path tokens' },
                offset: { type: 'number' },
                limit: { type: 'number' }
            },
            required: ['layerId']
        }
    },
    {
        name: 'inspect_property_capabilities',
        description: 'Inspect runtime mutability, value constraints, min/max, and expression support for a property path.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number' },
                layerId: { type: 'number' },
                path: { type: 'string' }
            },
            required: ['layerId', 'path']
        }
    },
    {
        name: 'get_keyframes',
        description: 'Scan animated properties in a comp, or read detailed keyframe times/values/interpolation for a specific layer property path.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number' },
                layerId: { type: 'number' },
                path: { type: 'string' }
            }
        }
    },
    {
        name: 'get_expressions',
        description: 'Read all expressions in a composition (optionally filtered by layerIds), including any expressionError.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number' },
                layerIds: { type: 'array', items: { type: 'number' } }
            }
        }
    },
    {
        name: 'list_effects',
        description: 'Search installed After Effects effects and third-party plugins by name, category, or matchName.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string' },
                category: { type: 'string' },
                scope: { type: 'string', enum: ['menu', 'all'] },
                offset: { type: 'number' },
                limit: { type: 'number' }
            }
        }
    },
    {
        name: 'list_fonts',
        description: 'List installed fonts available in After Effects (supports search query).',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string' },
                limit: { type: 'number' }
            }
        }
    },
    {
        name: 'search_project',
        description: 'Search all compositions in the project for layers matching a name query.',
        inputSchema: {
            type: 'object',
            properties: { query: { type: 'string' } },
            required: ['query']
        }
    },
    {
        name: 'run_extendscript',
        description: 'Execute inline ExtendScript (ES3 syntax!) in one Undo group. Returns result, $.writeln diagnostics, project diff and expressionErrors (expressions broken by the script are auto-detected). If the script throws, ALL its changes are auto-rolled back and a short `recoveryId` is returned: fix it with run_extendscript({ recoveryId, edits: [{ oldText, newText }] }) where each oldText is an exact unique snippet of the failed script - never resend the full script.',
        inputSchema: {
            type: 'object',
            properties: {
                code: { type: 'string', description: 'ES3 ExtendScript code to execute. Use `return ...;` to return a value.' },
                undoName: { type: 'string', description: 'Label shown in AE Edit -> Undo menu' },
                recoveryId: { type: 'string', description: 'recoveryId from a failed run; combine with edits instead of resending code' },
                edits: {
                    type: 'array',
                    description: 'With recoveryId: each item replaces one exact, unique oldText from the failed script with newText',
                    items: {
                        type: 'object',
                        properties: { oldText: { type: 'string' }, newText: { type: 'string' } },
                        required: ['oldText', 'newText']
                    }
                }
            },
            required: []
        }
    },
    {
        name: 'preview_frames',
        description: 'Render a multi-frame Contact Sheet JPEG (6-8 frames by default) from either an After Effects composition (compId / active comp) OR any local video file (sourcePath, e.g. user-attached .mp4/.mov reference video). Returns contactSheetPath on disk + visual image data so you can inspect motion, lighting, and layout across time.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number', description: 'Optional composition ID (defaults to active comp when sourcePath is omitted)' },
                sourcePath: { type: 'string', description: 'Optional absolute path to a local video file (.mp4, .mov, etc.) to preview its frames' },
                count: { type: 'number', description: 'Number of evenly spaced frames to sample (1-10, default 6 for short clips, 8 for >=4s)' },
                times: { type: 'array', items: { type: 'number' }, description: 'Optional explicit timestamps in seconds (overrides count)' },
                range: { type: 'array', items: { type: 'number' }, description: 'Optional [startSec, endSec] to zoom into a short time window (e.g. a 0.6s flash) with evenly spaced dense frames' },
                maxWidth: { type: 'number', description: 'Max contact sheet width in pixels (default 1080)' }
            }
        }
    },
    {
        name: 'reframe_layer',
        description: 'Plan or apply a deterministic 2D reframe for a footage/precomp layer so the subject stays centered and covers the composition without black bars.',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number' },
                layerId: { type: 'number' },
                subjectX: { type: 'number', description: 'Normalized subject X (0..1, default 0.5)' },
                subjectY: { type: 'number', description: 'Normalized subject Y (0..1, default 0.5)' },
                zoom: { type: 'number', description: 'Zoom multiplier >= 1.0 (default 1.0)' },
                time: { type: 'number', description: 'Optional timestamp to set keyframe at' },
                apply: { type: 'boolean', description: 'Set false to dry-run without modifying layer (default true)' }
            },
            required: ['layerId']
        }
    },
    {
        name: 'create_rig',
        description: 'Create a Control Rig Null layer (or attach to existing layerId) with organized Expression Controls (slider, color, checkbox, point, angle, layer).',
        inputSchema: {
            type: 'object',
            properties: {
                compId: { type: 'number' },
                layerId: { type: 'number' },
                name: { type: 'string', description: 'Name for the control rig layer' },
                controls: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            name: { type: 'string' },
                            type: { type: 'string', enum: ['slider', 'color', 'checkbox', 'point', 'angle', 'layer'] },
                            value: {}
                        },
                        required: ['name', 'type']
                    }
                }
            },
            required: ['controls']
        }
    },
    {
        name: 'presets',
        description: 'List or apply built-in kinetic caption presets (Clean, Karaoke, Pop, Neon, Rise, Typewriter).',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'apply'] },
                presetId: { type: 'string' },
                compId: { type: 'number' },
                text: { type: 'string' },
                startTime: { type: 'number' },
                duration: { type: 'number' },
                fontSize: { type: 'number' }
            },
            required: ['action']
        }
    },
    {
        name: 'stock_media',
        description: 'Search Pexels and/or Pixabay for stock photos or videos, or download and import a result directly into After Effects.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['search', 'import'] },
                query: { type: 'string', description: 'Search query (for action=search)' },
                mediaType: { type: 'string', enum: ['photo', 'video'], description: 'Default photo' },
                url: { type: 'string', description: 'Direct download URL returned by search (for action=import)' },
                filename: { type: 'string', description: 'Optional filename for imported asset' },
                addToComp: { type: 'boolean', description: 'Also add imported asset to active comp' },
                limit: { type: 'number' }
            },
            required: ['action']
        }
    },
    {
        name: 'transcribe_audio',
        description: 'Transcribe a local audio or video file into text with word-level timestamps using ElevenLabs Speech-to-Text or OpenAI Whisper.',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Absolute local path to audio/video file' },
                language: { type: 'string', description: 'Optional ISO language code (e.g. zh, en)' }
            },
            required: ['filePath']
        }
    },
    {
        name: 'generate_image',
        description: 'Generate an image from a text prompt using the configured Image Generation API (OpenRouter / OpenAI / Gemini) and import it into After Effects.',
        inputSchema: {
            type: 'object',
            properties: {
                prompt: { type: 'string' },
                filename: { type: 'string' },
                addToComp: { type: 'boolean' }
            },
            required: ['prompt']
        }
    },
    {
        name: 'import_local_file',
        description: 'Import any local media/asset file (image, video, audio, PSD, AI, AEP, etc. — such as a user-attached reference file) into the After Effects project, and optionally add it to the active composition.',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Absolute local file path to import' },
                compId: { type: 'number', description: 'Optional target composition ID' },
                addToComp: { type: 'boolean', description: 'Whether to add imported item as a layer in the comp (default true)' }
            },
            required: ['filePath']
        }
    },
    {
        name: 'project_folder_list',
        description: 'List files and folders beside the currently saved Adobe After Effects project (.aep).',
        inputSchema: {
            type: 'object',
            properties: { subPath: { type: 'string' } }
        }
    },
    {
        name: 'project_folder_read',
        description: 'Read a UTF-8 text file beside the saved Adobe project.',
        inputSchema: {
            type: 'object',
            properties: { relativePath: { type: 'string' } },
            required: ['relativePath']
        }
    },
    {
        name: 'project_folder_write',
        description: 'Create or replace a UTF-8 text file beside the saved Adobe project.',
        inputSchema: {
            type: 'object',
            properties: {
                relativePath: { type: 'string' },
                content: { type: 'string' }
            },
            required: ['relativePath', 'content']
        }
    },
    {
        name: 'use_skill',
        description: 'Load a saved local workflow skill by ID, or pass id="list" to see all available skills.',
        inputSchema: {
            type: 'object',
            properties: { id: { type: 'string' } },
            required: ['id']
        }
    },
    {
        name: 'create_skill',
        description: 'Create a reusable local After Effects workflow skill.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                content: { type: 'string' }
            },
            required: ['title', 'content']
        }
    },
    {
        name: 'edit_skill',
        description: 'Edit an existing local skill by merging provided fields.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                content: { type: 'string' }
            },
            required: ['id']
        }
    }
];

async function getProjectFolder() {
    const overview = await cepBridge.callHost('projectOverview', {});
    if (!overview.ok || !overview.projectFolder) {
        throw new Error('Project is not saved yet. Save the .aep file first to use project folder tools.');
    }
    return overview.projectFolder;
}

function safeResolveInFolder(baseDir, relPath) {
    const resolved = path.resolve(baseDir, relPath || '.');
    const normalizedBase = path.resolve(baseDir);
    if (!resolved.startsWith(normalizedBase)) {
        throw new Error('Path traversal outside the project folder is not allowed.');
    }
    return resolved;
}

const FRAMES_OUTPUT_DIR = path.join(os.tmpdir(), 'openae-frames');

async function extractVideoFramesViaDom(videoPath, requestedTimes, requestedCount = 6, maxWidth = 1080, range = null) {
    if (typeof document === 'undefined') return null;
    return new Promise((resolve) => {
        const video = document.createElement('video');
        video.muted = true;
        video.preload = 'auto';
        const fileUrl = 'file:///' + path.resolve(videoPath).replace(/\\/g, '/').replace(/^\/+/, '');
        let settled = false;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            try { video.removeAttribute('src'); video.load(); } catch (_) {}
            resolve(val);
        };
        const timer = setTimeout(() => finish(null), 7000);

        video.onerror = () => { clearTimeout(timer); finish(null); };
        video.onloadedmetadata = async () => {
            try {
                const dur = Number(video.duration);
                const vw = video.videoWidth;
                const vh = video.videoHeight;
                if (!dur || !isFinite(dur) || !vw || !vh) {
                    clearTimeout(timer);
                    return finish(null);
                }
                let times = [];
                if (Array.isArray(requestedTimes) && requestedTimes.length > 0) {
                    times = requestedTimes.slice(0, 10).map(t => Math.max(0, Math.min(dur - 0.02, Number(t) || 0)));
                } else {
                    const cnt = Math.max(1, Math.min(10, Number(requestedCount) || 6));
                    let t0 = 0;
                    let t1 = Math.max(0.05, dur - 0.05);
                    if (Array.isArray(range) && range.length >= 2 && Number.isFinite(Number(range[0])) && Number.isFinite(Number(range[1]))) {
                        t0 = Math.max(0, Math.min(Number(range[0]), Number(range[1])));
                        t1 = Math.min(dur - 0.02, Math.max(Number(range[0]), Number(range[1])));
                        if (t1 <= t0) t1 = t0 + 0.05;
                    }
                    for (let i = 0; i < cnt; i++) {
                        times.push(cnt === 1 ? t0 : Number((t0 + (i / (cnt - 1)) * (t1 - t0)).toFixed(2)));
                    }
                }

                const cols = times.length === 1 ? 1 : (times.length <= 4 ? 2 : 3);
                const rows = Math.ceil(times.length / cols);
                const cellW = Math.min(Math.round(maxWidth / cols), vw);
                const cellH = Math.round(cellW * (vh / vw));
                const canvas = document.createElement('canvas');
                canvas.width = cols * cellW;
                canvas.height = rows * cellH;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#101012';
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                for (let i = 0; i < times.length; i++) {
                    await new Promise((resSeek) => {
                        const onSeeked = () => { video.removeEventListener('seeked', onSeeked); resSeek(); };
                        video.addEventListener('seeked', onSeeked);
                        video.currentTime = times[i];
                    });
                    const c = i % cols;
                    const r = Math.floor(i / cols);
                    const x = c * cellW;
                    const y = r * cellH;
                    ctx.drawImage(video, x, y, cellW, cellH);
                    ctx.fillStyle = 'rgba(0,0,0,0.68)';
                    ctx.fillRect(x + 6, y + 6, 98, 22);
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 12px monospace';
                    ctx.fillText(`#${i + 1} ${times[i].toFixed(2)}s`, x + 11, y + 21);
                }

                clearTimeout(timer);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
                const base64 = dataUrl.split(',')[1];
                if (!fs.existsSync(FRAMES_OUTPUT_DIR)) fs.mkdirSync(FRAMES_OUTPUT_DIR, { recursive: true });
                const contactSheetPath = path.join(FRAMES_OUTPUT_DIR, `source_sheet_${Date.now()}.jpg`);
                fs.writeFileSync(contactSheetPath, Buffer.from(base64, 'base64'));

                finish({
                    ok: true,
                    label: path.basename(videoPath),
                    sourcePath: videoPath,
                    framesRendered: times.length,
                    times,
                    contactSheetPath,
                    instruction: 'Read/view contactSheetPath if you need direct file inspection of the rendered frames.',
                    _image: {
                        mimeType: 'image/jpeg',
                        base64,
                        width: canvas.width,
                        height: canvas.height
                    }
                });
            } catch (_) {
                clearTimeout(timer);
                finish(null);
            }
        };
        video.src = fileUrl;
    });
}

async function stitchContactSheet(renderedFrames, maxWidth = 1080) {
    if (!fs.existsSync(FRAMES_OUTPUT_DIR)) fs.mkdirSync(FRAMES_OUTPUT_DIR, { recursive: true });

    if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
        const loaded = await Promise.all(renderedFrames.map((fr) => new Promise((resolve, reject) => {
            const b64 = fs.readFileSync(fr.path).toString('base64');
            const img = new Image();
            img.onload = () => resolve({ ...fr, img });
            img.onerror = reject;
            img.src = `data:image/png;base64,${b64}`;
        })));
        const cols = loaded.length === 1 ? 1 : (loaded.length <= 4 ? 2 : 3);
        const rows = Math.ceil(loaded.length / cols);
        const cellW = Math.min(Math.round(maxWidth / cols), loaded[0].img.width);
        const cellH = Math.round(cellW * (loaded[0].img.height / loaded[0].img.width));
        const canvas = document.createElement('canvas');
        canvas.width = cols * cellW;
        canvas.height = rows * cellH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#111111';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        loaded.forEach((item, idx) => {
            const c = idx % cols;
            const r = Math.floor(idx / cols);
            const x = c * cellW;
            const y = r * cellH;
            ctx.drawImage(item.img, x, y, cellW, cellH);
            ctx.fillStyle = 'rgba(0,0,0,0.68)';
            ctx.fillRect(x + 6, y + 6, 98, 22);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 12px monospace';
            ctx.fillText(`#${idx + 1} ${Number(item.time).toFixed(2)}s`, x + 11, y + 21);
        });
        const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        const base64 = dataUrl.split(',')[1];
        const contactSheetPath = path.join(FRAMES_OUTPUT_DIR, `comp_sheet_${Date.now()}.jpg`);
        fs.writeFileSync(contactSheetPath, Buffer.from(base64, 'base64'));
        return {
            mimeType: 'image/jpeg',
            base64,
            width: canvas.width,
            height: canvas.height,
            contactSheetPath
        };
    }

    // Headless Node fallback: persist first PNG
    const first = renderedFrames[0];
    const contactSheetPath = path.join(FRAMES_OUTPUT_DIR, `comp_frame_${Date.now()}.png`);
    fs.copyFileSync(first.path, contactSheetPath);
    return {
        mimeType: 'image/png',
        base64: fs.readFileSync(contactSheetPath).toString('base64'),
        width: first.width,
        height: first.height,
        contactSheetPath
    };
}

const PNG_IEND_TAIL = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]);

function sleepMs(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isPngFileComplete(filePath) {
    try {
        if (!fs.existsSync(filePath)) return false;
        const stat = fs.statSync(filePath);
        if (!stat || stat.size < PNG_IEND_TAIL.length) return false;
        const fd = fs.openSync(filePath, 'r');
        const tail = Buffer.alloc(PNG_IEND_TAIL.length);
        fs.readSync(fd, tail, 0, PNG_IEND_TAIL.length, stat.size - PNG_IEND_TAIL.length);
        fs.closeSync(fd);
        return tail.equals(PNG_IEND_TAIL);
    } catch (_) {
        return false;
    }
}

async function waitForAsyncFrameFile(outPath, timeoutMs = 45000) {
    const deadline = Date.now() + timeoutMs;
    let settled = false;
    while (Date.now() < deadline) {
        if (!settled) {
            const poll = await cepBridge.callHost('pollFrameRender', {});
            if (poll && poll.ok && poll.state !== 'rendering') {
                settled = true;
                if (poll.error) return { ok: false, error: poll.error };
            }
        }
        if (settled && isPngFileComplete(outPath)) {
            return { ok: true };
        }
        await sleepMs(90);
    }
    if (isPngFileComplete(outPath)) return { ok: true };
    return { ok: false, error: 'Timed out waiting for After Effects to finish writing preview PNG.' };
}

async function handlePreviewFrames(args) {
    if (!fs.existsSync(FRAMES_OUTPUT_DIR)) fs.mkdirSync(FRAMES_OUTPUT_DIR, { recursive: true });
    const maxWidth = args.maxWidth || 1080;

    // Fast path for external video files (.mp4, .webm, etc.) via Chromium HTML5 Video + Canvas (< 0.5s!)
    if (args.sourcePath && fs.existsSync(args.sourcePath)) {
        const fastDomSheet = await extractVideoFramesViaDom(args.sourcePath, args.times, args.count || 6, maxWidth, args.range);
        if (fastDomSheet && fastDomSheet.ok) {
            return fastDomSheet;
        }
    }

    // Async-safe AE 2025/2026+ Frame Render Pipeline (prepare -> per-frame start + poll + PNG IEND verify -> stitch)
    const target = await cepBridge.callHost('preparePreviewTarget', {
        compId: args.compId,
        sourcePath: args.sourcePath,
        times: args.times,
        range: args.range,
        count: args.count
    });
    if (!target.ok) return target;

    const times = Array.isArray(target.times) && target.times.length > 0 ? target.times : [0];
    const cols = times.length === 1 ? 1 : (times.length <= 4 ? 2 : 3);
    const perCellMax = Math.max(360, Math.min(640, Math.round(maxWidth / cols)));
    const rendered = [];

    try {
        const batchPrefix = `fr_${Date.now()}_`;
        for (let i = 0; i < times.length; i++) {
            const outPath = path.join(FRAMES_OUTPUT_DIR, `${batchPrefix}${i}.png`);
            const started = await cepBridge.callHost('startFrameRender', {
                itemId: target.itemId,
                time: times[i],
                outputPath: outPath,
                maxSize: perCellMax
            });
            if (!started.ok) {
                if (rendered.length > 0) break;
                return started;
            }
            const waited = await waitForAsyncFrameFile(outPath, 45000);
            if (!waited.ok) {
                if (rendered.length > 0) break;
                return waited;
            }
            rendered.push({
                time: started.time,
                width: started.width,
                height: started.height,
                path: outPath
            });
            await sleepMs(25);
        }
    } finally {
        await cepBridge.callHost('cleanupPreviewTarget', {
            temporaryFootageId: target.temporaryFootageId
        });
    }

    if (rendered.length === 0) {
        return { ok: false, error: 'After Effects did not produce any preview PNG frames.' };
    }

    const sheet = await stitchContactSheet(rendered, maxWidth);
    for (const r of rendered) {
        try { fs.unlinkSync(r.path); } catch (_) {}
    }

    return {
        ok: true,
        label: target.label,
        compId: target.temporaryFootageId ? null : target.itemId,
        framesRendered: rendered.length,
        times: rendered.map(r => r.time),
        contactSheetPath: sheet.contactSheetPath,
        instruction: 'Read/view contactSheetPath if you need direct file inspection of the rendered frames.',
        _image: {
            mimeType: sheet.mimeType,
            base64: sheet.base64,
            width: sheet.width,
            height: sheet.height
        }
    };
}

async function handleStockMedia(args) {
    const settings = loadSettings();
    const { pexelsApiKey, pixabayApiKey } = settings.media;

    if (args.action === 'search') {
        if (!pexelsApiKey && !pixabayApiKey) {
            return { ok: false, error: 'No Pexels or Pixabay API key configured. Please add one in Settings -> Media APIs.' };
        }
        const mediaType = args.mediaType || 'photo';
        const limit = Math.min(10, Number(args.limit) || 5);
        const results = [];

        if (pexelsApiKey) {
            const endpoint = mediaType === 'video'
                ? `https://api.pexels.com/videos/search?query=${encodeURIComponent(args.query || 'abstract')}&per_page=${limit}`
                : `https://api.pexels.com/v1/search?query=${encodeURIComponent(args.query || 'abstract')}&per_page=${limit}`;
            const resp = await fetch(endpoint, { headers: { Authorization: pexelsApiKey } });
            if (resp.ok) {
                const json = await resp.json();
                if (mediaType === 'video' && Array.isArray(json.videos)) {
                    for (const v of json.videos) {
                        const file = (v.video_files || []).find(f => f.quality === 'hd') || (v.video_files || [])[0];
                        if (file) results.push({ source: 'pexels', id: v.id, type: 'video', width: file.width, height: file.height, duration: v.duration, url: file.link });
                    }
                } else if (Array.isArray(json.photos)) {
                    for (const p of json.photos) {
                        results.push({ source: 'pexels', id: p.id, type: 'photo', width: p.width, height: p.height, alt: p.alt, url: p.src.large2x || p.src.original });
                    }
                }
            }
        }

        if (pixabayApiKey) {
            const endpoint = mediaType === 'video'
                ? `https://pixabay.com/api/videos/?key=${encodeURIComponent(pixabayApiKey)}&q=${encodeURIComponent(args.query || 'abstract')}&per_page=${limit}`
                : `https://pixabay.com/api/?key=${encodeURIComponent(pixabayApiKey)}&q=${encodeURIComponent(args.query || 'abstract')}&per_page=${limit}`;
            const resp = await fetch(endpoint);
            if (resp.ok) {
                const json = await resp.json();
                for (const h of (json.hits || [])) {
                    if (mediaType === 'video') {
                        const v = (h.videos && (h.videos.large || h.videos.medium)) || null;
                        if (v) results.push({ source: 'pixabay', id: h.id, type: 'video', width: v.width, height: v.height, duration: h.duration, url: v.url });
                    } else {
                        results.push({ source: 'pixabay', id: h.id, type: 'photo', width: h.imageWidth, height: h.imageHeight, tags: h.tags, url: h.largeImageURL });
                    }
                }
            }
        }

        return { ok: true, count: results.length, results };
    }

    if (args.action === 'import') {
        if (!args.url) return { ok: false, error: 'url is required for stock_media import.' };
        const resp = await fetch(args.url);
        if (!resp.ok) return { ok: false, error: `Failed to download media: HTTP ${resp.status}` };
        const buf = Buffer.from(await resp.arrayBuffer());
        const ext = path.extname(new URL(args.url).pathname) || (args.mediaType === 'video' ? '.mp4' : '.jpg');
        const outDir = path.join(os.tmpdir(), 'openae-assets');
        if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
        const outPath = path.join(outDir, args.filename || `stock_${Date.now()}${ext}`);
        fs.writeFileSync(outPath, buf);
        return cepBridge.callHost('importMedia', { filePath: outPath, addToComp: args.addToComp !== false });
    }

    return { ok: false, error: 'Unsupported stock_media action.' };
}

async function handleTranscribeAudio(args) {
    const settings = loadSettings();
    if (!args.filePath || !fs.existsSync(args.filePath)) {
        return { ok: false, error: `Audio file not found: ${args.filePath}` };
    }
    const buf = fs.readFileSync(args.filePath);
    const filename = path.basename(args.filePath);

    if (settings.media.elevenLabsApiKey) {
        const form = new FormData();
        form.append('file', new Blob([buf]), filename);
        form.append('model_id', 'scribe_v1');
        if (args.language) form.append('language_code', args.language);
        const resp = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
            method: 'POST',
            headers: { 'xi-api-key': settings.media.elevenLabsApiKey },
            body: form
        });
        const data = await resp.json();
        if (!resp.ok) return { ok: false, error: data.detail || `ElevenLabs HTTP ${resp.status}` };
        return { ok: true, provider: 'elevenlabs', text: data.text, words: data.words || [] };
    }

    if (settings.providers.openai.apiKey) {
        const form = new FormData();
        form.append('file', new Blob([buf]), filename);
        form.append('model', 'whisper-1');
        form.append('response_format', 'verbose_json');
        form.append('timestamp_granularities[]', 'word');
        if (args.language) form.append('language', args.language);
        const resp = await fetch(`${settings.providers.openai.baseUrl}/audio/transcriptions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${settings.providers.openai.apiKey}` },
            body: form
        });
        const data = await resp.json();
        if (!resp.ok) return { ok: false, error: data.error?.message || `OpenAI Whisper HTTP ${resp.status}` };
        return { ok: true, provider: 'openai-whisper', text: data.text, words: data.words || [] };
    }

    return { ok: false, error: 'No ElevenLabs or OpenAI API key configured for audio transcription.' };
}

async function handleGenerateImage(args) {
    const settings = loadSettings();
    const provider = settings.media.imageGenProvider || 'openrouter';
    const model = settings.media.imageGenModel || 'google/gemini-2.5-flash-image-preview';
    const outDir = path.join(os.tmpdir(), 'openae-assets');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, args.filename || `gen_${Date.now()}.png`);

    if (provider === 'openai') {
        const key = settings.providers.openai.apiKey;
        if (!key) return { ok: false, error: 'OpenAI API key is not configured.' };
        const resp = await fetch(`${settings.providers.openai.baseUrl}/images/generations`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
            body: JSON.stringify({ model: model || 'gpt-image-1', prompt: args.prompt, n: 1, response_format: 'b64_json' })
        });
        const data = await resp.json();
        if (!resp.ok) return { ok: false, error: data.error?.message || `OpenAI Image HTTP ${resp.status}` };
        const b64 = data.data?.[0]?.b64_json;
        if (!b64) return { ok: false, error: 'No image data returned.' };
        fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
        return cepBridge.callHost('importMedia', { filePath: outPath, addToComp: args.addToComp !== false });
    }

    // Default: OpenRouter multimodal image generation
    const key = settings.providers.openrouter.apiKey;
    if (!key) return { ok: false, error: 'OpenRouter API key is not configured for image generation.' };
    const resp = await fetch(`${settings.providers.openrouter.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
            model,
            modalities: ['image', 'text'],
            messages: [{ role: 'user', content: args.prompt }]
        })
    });
    const data = await resp.json();
    if (!resp.ok) return { ok: false, error: data.error?.message || `OpenRouter Image HTTP ${resp.status}` };
    const imgUrl = data.choices?.[0]?.message?.images?.[0]?.image_url?.url;
    if (!imgUrl) return { ok: false, error: 'Model did not return an image payload.' };
    const b64 = imgUrl.replace(/^data:image\/\w+;base64,/, '');
    fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
    return cepBridge.callHost('importMedia', { filePath: outPath, addToComp: args.addToComp !== false });
}

async function executeTool(name, args = {}) {
    switch (name) {
        case 'initialize_session': {
            const overview = await cepBridge.callHost('projectOverview', {});
            return {
                ok: true,
                instructions: 'You are OpenAE Copilot inside Adobe After Effects. Always write ES3-compatible ExtendScript (use var, function(){}, no let/const/arrow functions). Use preview_frames to visually inspect your work.',
                project: overview,
                skills: skills.listSkills(),
                captionPresets: CAPTION_PRESETS
            };
        }
        case 'project_overview': return cepBridge.callHost('projectOverview', args);
        case 'list_layers': return cepBridge.callHost('listLayers', args);
        case 'get_properties': return cepBridge.callHost('getProperties', args);
        case 'scan_property_tree': return cepBridge.callHost('scanPropertyTree', args);
        case 'inspect_property_capabilities': return cepBridge.callHost('inspectPropertyCapabilities', args);
        case 'get_keyframes': return cepBridge.callHost('getKeyframes', args);
        case 'get_expressions': return cepBridge.callHost('getExpressions', args);
        case 'list_effects': return cepBridge.callHost('listEffects', args);
        case 'list_fonts': return cepBridge.callHost('listFonts', args);
        case 'search_project': return cepBridge.callHost('searchProject', args);
        case 'run_extendscript': return cepBridge.callHost('runExtendScript', args);
        case 'preview_frames': return handlePreviewFrames(args);
        case 'reframe_layer': return cepBridge.callHost('reframeLayer', args);
        case 'create_rig': return cepBridge.callHost('createRig', args);
        case 'presets':
            if (args.action === 'list') return { ok: true, presets: CAPTION_PRESETS };
            return cepBridge.callHost('applyCaptionPreset', args);
        case 'stock_media': return handleStockMedia(args);
        case 'transcribe_audio': return handleTranscribeAudio(args);
        case 'generate_image': return handleGenerateImage(args);
        case 'import_local_file':
            return cepBridge.callHost('importMedia', {
                filePath: args.filePath,
                compId: args.compId,
                addToComp: args.addToComp !== false
            });
        case 'project_folder_list': {
            const base = await getProjectFolder();
            const dir = safeResolveInFolder(base, args.subPath || '');
            const entries = fs.readdirSync(dir, { withFileTypes: true }).map(e => ({
                name: e.name,
                type: e.isDirectory() ? 'directory' : 'file'
            }));
            return { ok: true, directory: dir, entries };
        }
        case 'project_folder_read': {
            const base = await getProjectFolder();
            const file = safeResolveInFolder(base, args.relativePath);
            return { ok: true, path: file, content: fs.readFileSync(file, 'utf8') };
        }
        case 'project_folder_write': {
            const base = await getProjectFolder();
            const file = safeResolveInFolder(base, args.relativePath);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, String(args.content || ''), 'utf8');
            return { ok: true, path: file, bytes: Buffer.byteLength(String(args.content || ''), 'utf8') };
        }
        case 'use_skill':
            if (args.id === 'list') return { ok: true, skills: skills.listSkills() };
            return { ok: true, skill: skills.getSkill(args.id) };
        case 'create_skill':
            return { ok: true, skill: skills.createSkill(args) };
        case 'edit_skill':
            return { ok: true, skill: skills.editSkill(args) };
        default:
            return { ok: false, error: `Unknown tool: ${name}` };
    }
}

module.exports = {
    TOOL_DEFINITIONS,
    CAPTION_PRESETS,
    FRAMES_OUTPUT_DIR,
    extractVideoFramesViaDom,
    executeTool
};
