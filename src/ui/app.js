/**
 * OpenAE Copilot — Main Panel UI Controller
 * Supports Chat, Quick Model Switching, Tool Cards, and Universal Reference File Attachments
 * (File Picker + Drag & Drop + Clipboard Ctrl+V Paste for ALL file types).
 */

const cepRequire = (typeof window !== 'undefined' && window.cep_node && window.cep_node.require)
    ? window.cep_node.require
    : require;

const fs = cepRequire('fs');
const path = cepRequire('path');
const { spawnSync } = cepRequire('child_process');
const cepBridge = cepRequire(path.join(__dirname, 'src', 'bridge', 'cepBridge.js'));
const { loadSettings, saveSettings, SETTINGS_FILE } = cepRequire(path.join(__dirname, 'src', 'core', 'settings.js'));
const { getModelsForProvider } = cepRequire(path.join(__dirname, 'src', 'core', 'models.js'));
const { createAttachmentFromInput, rehydrateAttachment } = cepRequire(path.join(__dirname, 'src', 'core', 'attachments.js'));
const {
    createSessionId,
    listSessions,
    loadSession,
    saveSession,
    deleteSession,
    loadLatestSessionForProject
} = cepRequire(path.join(__dirname, 'src', 'core', 'chatStore.js'));
const mcpServer = cepRequire(path.join(__dirname, 'src', 'core', 'mcpServer.js'));
const { runAgentTurn, getCliSessions, setCliSessions, resetCliSessions } = cepRequire(path.join(__dirname, 'src', 'core', 'providers.js'));

const chatArea = document.getElementById('chatArea');
const welcomeBox = document.getElementById('welcomeBox');
const promptInput = document.getElementById('promptInput');
const sendBtn = document.getElementById('sendBtn');
const stopBtn = document.getElementById('stopBtn');
const newChatBtn = document.getElementById('newChatBtn');
const historyBtn = document.getElementById('historyBtn');
const settingsBtn = document.getElementById('settingsBtn');
const historyModal = document.getElementById('historyModal');
const closeHistoryBtn = document.getElementById('closeHistoryBtn');
const historyCloseFooterBtn = document.getElementById('historyCloseFooterBtn');
const historyNewChatBtn = document.getElementById('historyNewChatBtn');
const historySearchInput = document.getElementById('historySearchInput');
const historyOnlyCurrent = document.getElementById('historyOnlyCurrent');
const historyList = document.getElementById('historyList');
const providerSelect = document.getElementById('providerSelect');
const compStatus = document.getElementById('compStatus');
const mcpDot = document.getElementById('mcpDot');
const mcpLabel = document.getElementById('mcpLabel');
const modelSelect = document.getElementById('modelSelect');
const attachBtn = document.getElementById('attachBtn');
const fileInput = document.getElementById('fileInput');
const attachmentBar = document.getElementById('attachmentBar');
const dropOverlay = document.getElementById('dropOverlay');
const confirmModal = document.getElementById('confirmModal');
const confirmCode = document.getElementById('confirmCode');
const approveScriptBtn = document.getElementById('approveScriptBtn');
const declineScriptBtn = document.getElementById('declineScriptBtn');

let settings = loadSettings();
let history = [];
let pendingAttachments = [];
let activeAbort = null;
let isBusy = false;
let dragDepth = 0;
let uiLog = [];
let chatProjectKey = '__unsaved__';
let currentSessionId = createSessionId();
let chatReady = false;
let chatLoading = false;

function persistChat() {
    if (!chatReady || uiLog.length === 0) return;
    currentSessionId = saveSession(currentSessionId, chatProjectKey, {
        history,
        uiLog,
        cliSessions: getCliSessions()
    });
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function formatSimpleMarkdown(text) {
    let html = escapeHtml(text);
    html = html.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, _lang, code) => `<pre><code>${code}</code></pre>`);
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return html;
}

const TOOL_LABELS = {
    initialize_session: { icon: '🚀', title: '初始化 AE 会话' },
    project_overview: { icon: '🔍', title: '读取工程概览' },
    list_layers: { icon: '📋', title: '列出合成图层' },
    get_properties: { icon: '🔎', title: '搜索图层属性' },
    scan_property_tree: { icon: '🌳', title: '扫描属性树' },
    inspect_property_capabilities: { icon: '🧪', title: '检查属性约束' },
    get_keyframes: { icon: '⏱', title: '读取关键帧' },
    get_expressions: { icon: '𝑓', title: '读取表达式' },
    list_effects: { icon: '✨', title: '搜索 AE 特效插件' },
    list_fonts: { icon: '🔤', title: '检索已安装字体' },
    search_project: { icon: '🔎', title: '全工程搜索图层' },
    run_extendscript: { icon: '▶', title: '执行 AE 脚本' },
    preview_frames: { icon: '🖼', title: '渲染多帧画面预览' },
    reframe_layer: { icon: '📐', title: '智能重构图' },
    create_rig: { icon: '🎚', title: '创建控制面板 Rig' },
    presets: { icon: '💬', title: '应用动态字幕预设' },
    stock_media: { icon: '🎞', title: '搜索/导入素材库' },
    transcribe_audio: { icon: '🎙', title: '音频语音转字幕' },
    generate_image: { icon: '🎨', title: 'AI 生成图像素材' },
    import_local_file: { icon: '📥', title: '导入本地参考文件' },
    view_file: { icon: '👁', title: '查看参考画面' },
    read_file: { icon: '👁', title: '查看参考画面' },
    Read: { icon: '👁', title: '查看参考画面' }
};

function summarizeToolResult(toolName, args, result) {
    if (!result) return '完成';
    if (result.ok === false) return `失败: ${String(result.error || '').slice(0, 40)}`;
    switch (toolName) {
        case 'preview_frames':
            return `${result.framesRendered || 1} 帧 · ${result.label || (args.sourcePath ? path.basename(args.sourcePath) : '当前合成')}`;
        case 'project_overview':
        case 'initialize_session': {
            const ac = result.activeComp || result.project?.activeComp;
            return ac ? `${ac.name} (${ac.width}×${ac.height})` : '已加载';
        }
        case 'list_layers':
            return `${(result.layers || []).length}/${result.totalLayers || 0} 层 · ${result.compName || ''}`;
        case 'list_effects':
            return `${(result.effects || []).length}/${result.total || 0} 个特效`;
        case 'create_rig':
            return `${(result.controls || []).length} 个控制器 · ${result.layerName || 'Rig'}`;
        case 'run_extendscript':
            return (result.diff && result.diff.length > 0) ? result.diff[0] : (args.undoName || '已执行');
        case 'import_local_file':
            return result.itemName || '已导入';
        default:
            return '✓ 完成';
    }
}

function scrollToBottom() {
    chatArea.scrollTop = chatArea.scrollHeight;
}

// ---------------------------------------------------------------------------
// Reference File Attachments UI & Handlers (Picker + Drag & Drop + Paste)
// ---------------------------------------------------------------------------
function renderAttachmentBar() {
    attachmentBar.innerHTML = '';
    if (pendingAttachments.length === 0) {
        attachmentBar.classList.add('hidden');
        return;
    }
    attachmentBar.classList.remove('hidden');

    for (const att of pendingAttachments) {
        const chip = document.createElement('div');
        chip.className = 'att-chip';
        chip.title = `${att.name} (${att.sizeLabel})\n${att.filePath}`;

        if (att.previewDataUrl) {
            const img = document.createElement('img');
            img.className = 'att-thumb';
            img.src = att.previewDataUrl;
            chip.appendChild(img);
        } else {
            const icon = document.createElement('span');
            icon.textContent = att.badge || '📄';
            icon.style.fontSize = '15px';
            chip.appendChild(icon);
        }

        const meta = document.createElement('div');
        meta.className = 'att-meta';
        meta.innerHTML = `<span class="att-name">${escapeHtml(att.name)}</span><span class="att-size">${escapeHtml(att.sizeLabel)}</span>`;
        chip.appendChild(meta);

        const rmBtn = document.createElement('button');
        rmBtn.className = 'att-remove';
        rmBtn.textContent = '×';
        rmBtn.title = '移除此参考文件';
        rmBtn.onclick = () => {
            pendingAttachments = pendingAttachments.filter(a => a.id !== att.id);
            renderAttachmentBar();
        };
        chip.appendChild(rmBtn);

        attachmentBar.appendChild(chip);
    }
}

async function addAttachmentInputs(inputs) {
    if (!inputs || inputs.length === 0) return;
    for (const item of inputs) {
        try {
            const att = await createAttachmentFromInput(item);
            // Deduplicate if same filePath is already pending
            if (!pendingAttachments.some(existing => existing.filePath === att.filePath && existing.name === att.name && existing.size === att.size)) {
                pendingAttachments.push(att);
            }
        } catch (err) {
            appendMessage('assistant', `添加参考文件失败：${err.message}`, 'error');
        }
    }
    renderAttachmentBar();
}

function decodeFileUri(uri) {
    let p = decodeURIComponent(String(uri || '').trim().replace(/^file:\/\/\/?/i, ''));
    if (process.platform === 'win32' && !/^[A-Za-z]:/.test(p)) {
        p = p.replace(/^\//, '');
    } else if (process.platform !== 'win32' && !p.startsWith('/')) {
        p = '/' + p;
    }
    return p;
}

// 1. Button File Picker (All file types)
attachBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
    if (fileInput.files && fileInput.files.length > 0) {
        await addAttachmentInputs(Array.from(fileInput.files));
        fileInput.value = '';
        promptInput.focus();
    }
});

// 2. Full-Window Drag & Drop
window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dropOverlay.classList.remove('hidden');
});

window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.add('hidden');
});

window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add('hidden');

    const dt = e.dataTransfer;
    if (!dt) return;

    if (dt.files && dt.files.length > 0) {
        await addAttachmentInputs(Array.from(dt.files));
        promptInput.focus();
        return;
    }

    // Fallback: file:// URI list dragged from external apps
    const uriList = dt.getData('text/uri-list') || '';
    const uris = uriList.split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('file://'));
    if (uris.length > 0) {
        await addAttachmentInputs(uris.map(decodeFileUri));
        promptInput.focus();
    }
});

// 3. Clipboard Paste (Ctrl+V: Screenshots, Copied Images, or Copied Explorer/Finder Files)
window.addEventListener('paste', async (e) => {
    const cd = e.clipboardData;
    if (!cd) return;

    const collectedFiles = [];
    if (cd.files && cd.files.length > 0) {
        for (const f of Array.from(cd.files)) collectedFiles.push(f);
    } else if (cd.items && cd.items.length > 0) {
        for (const item of Array.from(cd.items)) {
            if (item.kind === 'file') {
                const f = item.getAsFile();
                if (f) collectedFiles.push(f);
            }
        }
    }

    if (collectedFiles.length > 0) {
        // Only prevent default text paste if clipboard has no plain text alongside the file/image
        const plain = cd.getData('text/plain');
        if (!plain) e.preventDefault();
        await addAttachmentInputs(collectedFiles);
        return;
    }

    // Windows Explorer Ctrl+C file copy fallback (CF_HDROP via PowerShell when CEF clipboardData.files is empty)
    const plainText = cd.getData('text/plain');
    if (!plainText && process.platform === 'win32') {
        try {
            const ps = spawnSync('powershell.exe', [
                '-NoProfile', '-Sta', '-Command',
                '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }'
            ], { encoding: 'utf8', timeout: 2500, windowsHide: true });
            if (ps.status === 0 && ps.stdout) {
                const paths = ps.stdout.split(/\r?\n/).map(s => s.trim()).filter(p => p && fs.existsSync(p));
                if (paths.length > 0) {
                    e.preventDefault();
                    await addAttachmentInputs(paths);
                }
            }
        } catch (_) {}
    }
});

// ---------------------------------------------------------------------------
// Chat Rendering & Messaging
// ---------------------------------------------------------------------------
function insertBeforeActivityBar(node) {
    const actEl = document.getElementById('liveActivityBar');
    if (actEl && actEl.parentNode === chatArea) {
        chatArea.insertBefore(node, actEl);
    } else {
        chatArea.appendChild(node);
    }
}

function appendMessage(role, text, extraClass = '', attachments = []) {
    if (welcomeBox) welcomeBox.classList.add('hidden');
    const wrap = document.createElement('div');
    wrap.className = `msg ${role} ${extraClass}`.trim();

    if (Array.isArray(attachments) && attachments.length > 0) {
        const attBox = document.createElement('div');
        attBox.className = 'msg-attachments';
        for (const att of attachments) {
            if (att.previewDataUrl) {
                const img = document.createElement('img');
                img.className = 'msg-att-img';
                img.src = att.previewDataUrl;
                img.title = `${att.name} (${att.sizeLabel})`;
                attBox.appendChild(img);
            } else {
                const badge = document.createElement('div');
                badge.className = 'msg-att-file';
                badge.title = att.filePath;
                badge.textContent = `${att.badge || '📄'} ${att.name} (${att.sizeLabel})`;
                attBox.appendChild(badge);
            }
        }
        wrap.appendChild(attBox);
    }

    let bubble = null;
    if (text || attachments.length === 0) {
        bubble = document.createElement('div');
        bubble.className = 'bubble';
        bubble.innerHTML = role === 'user' ? escapeHtml(text) : formatSimpleMarkdown(text);
        wrap.appendChild(bubble);
    }

    insertBeforeActivityBar(wrap);
    scrollToBottom();
    return { wrap, bubble };
}

function appendToolCard(toolName, args) {
    if (welcomeBox) welcomeBox.classList.add('hidden');
    const meta = TOOL_LABELS[toolName] || { icon: '⚙', title: toolName };
    const details = document.createElement('details');
    details.className = 'tool-card running';
    const summary = document.createElement('summary');
    summary.innerHTML = `<span class="tool-title-left"><span>${meta.icon}</span><span>${escapeHtml(meta.title)}</span></span><span class="tool-meta-right">运行中…</span>`;
    const pre = document.createElement('pre');
    pre.textContent = JSON.stringify(args || {}, null, 2);
    details.appendChild(summary);
    details.appendChild(pre);
    insertBeforeActivityBar(details);
    scrollToBottom();
    return {
        meta,
        finishStatic(ok, summaryText, argsText) {
            const stateEl = summary.querySelector('.tool-meta-right');
            details.classList.remove('running');
            details.classList.add(ok ? 'done' : 'failed');
            stateEl.textContent = summaryText || (ok ? '✓ 完成' : '失败');
            if (!ok) stateEl.style.color = '#ef4444';
            pre.textContent = argsText || '';
        },
        finish(result) {
            const stateEl = summary.querySelector('.tool-meta-right');
            const ok = !(result && result.ok === false);
            details.classList.remove('running');
            details.classList.add(ok ? 'done' : 'failed');
            stateEl.textContent = summarizeToolResult(toolName, args || {}, result);
            if (!ok) stateEl.style.color = '#ef4444';

            const clean = { ...result };
            const img = clean._image;
            delete clean._image;
            pre.textContent = `输入参数:\n${JSON.stringify(args || {}, null, 2)}\n\n返回结果:\n${JSON.stringify(clean, null, 2).slice(0, 2000)}`;
            if (img && img.base64) {
                const imgEl = document.createElement('img');
                imgEl.className = 'preview-img';
                imgEl.src = `data:${img.mimeType};base64,${img.base64}`;
                details.appendChild(imgEl);
            }
            scrollToBottom();
        }
    };
}

function createLiveActivityBar() {
    let el = document.getElementById('liveActivityBar');
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'liveActivityBar';
    el.className = 'live-activity';
    el.innerHTML = `<span class="pulse-dot"></span><span id="liveActivityText">AI 正在思考与连接 AE… (0s)</span>`;
    chatArea.appendChild(el);
    scrollToBottom();
    const startTs = Date.now();
    let currentAction = 'AI 正在分析与思考';
    const timer = setInterval(() => {
        const txt = document.getElementById('liveActivityText');
        if (!txt) return;
        const sec = Math.floor((Date.now() - startTs) / 1000);
        txt.textContent = `${currentAction}… (${sec}s)`;
    }, 1000);
    return {
        setAction(label) {
            currentAction = label;
            const txt = document.getElementById('liveActivityText');
            if (txt) {
                const sec = Math.floor((Date.now() - startTs) / 1000);
                txt.textContent = `${currentAction}… (${sec}s)`;
            }
        },
        destroy() {
            clearInterval(timer);
            if (el && el.parentNode) el.remove();
        }
    };
}

function askScriptConfirmation(code) {
    return new Promise((resolve) => {
        confirmCode.textContent = code;
        confirmModal.classList.remove('hidden');
        const cleanup = (ans) => {
            confirmModal.classList.add('hidden');
            approveScriptBtn.onclick = null;
            declineScriptBtn.onclick = null;
            resolve(ans);
        };
        approveScriptBtn.onclick = () => cleanup(true);
        declineScriptBtn.onclick = () => cleanup(false);
    });
}

function syncHeaderUI() {
    const active = settings.activeProvider || 'gemini-cli';
    providerSelect.value = active;
    const p = settings.providers[active] || {};
    const currentModel = p.model === undefined || p.model === null ? '' : String(p.model);
    const options = getModelsForProvider(active);

    modelSelect.innerHTML = '';
    let matched = false;
    for (const opt of options) {
        const o = document.createElement('option');
        o.value = opt.id;
        o.textContent = opt.label;
        if (opt.id === currentModel) matched = true;
        modelSelect.appendChild(o);
    }
    if (!matched && currentModel !== '') {
        const customOpt = document.createElement('option');
        customOpt.value = currentModel;
        customOpt.textContent = `${currentModel} (自定义)`;
        modelSelect.appendChild(customOpt);
    }
    modelSelect.value = currentModel;
    if (modelSelect.selectedIndex === -1 && modelSelect.options.length > 0) {
        modelSelect.selectedIndex = 0;
    }
}

async function syncMcpServer() {
    if (settings.mcp && settings.mcp.enabled) {
        try {
            const info = await mcpServer.start(settings.mcp.port || 48912);
            mcpDot.classList.add('online');
            mcpLabel.textContent = `MCP :${info.port}`;
        } catch (err) {
            mcpDot.classList.remove('online');
            mcpLabel.textContent = 'MCP 端口冲突';
        }
    } else {
        await mcpServer.stop();
        mcpDot.classList.remove('online');
        mcpLabel.textContent = 'MCP 已关闭';
    }
}

async function applySavedSession(saved) {
    history = [];
    uiLog = [];
    pendingAttachments = [];
    renderAttachmentBar();
    chatArea.innerHTML = '';
    chatArea.appendChild(welcomeBox);
    welcomeBox.classList.remove('hidden');

    if (!saved || !Array.isArray(saved.uiLog) || saved.uiLog.length === 0) {
        currentSessionId = createSessionId();
        setCliSessions({});
        chatReady = true;
        return;
    }

    currentSessionId = saved.id || createSessionId();
    setCliSessions(saved.cliSessions || {});

    // Re-read thumbnails / base64 / storyboards for the most recent user turns only
    const attMap = new Map();
    const userTurnIdx = [];
    (saved.history || []).forEach((m, i) => { if (m.role === 'user') userTurnIdx.push(i); });
    const recentSet = new Set(userTurnIdx.slice(-4));
    for (let i = 0; i < (saved.history || []).length; i++) {
        const m = saved.history[i];
        if (!Array.isArray(m.attachments)) continue;
        for (const a of m.attachments) {
            attMap.set(a.id, recentSet.has(i) ? await rehydrateAttachment(a) : a);
        }
    }
    const mapAtts = (arr) => (arr || []).map(a => attMap.get(a.id) || a);

    history = (saved.history || []).map(m => (
        Array.isArray(m.attachments)
            ? { role: m.role, content: m.content, attachments: mapAtts(m.attachments) }
            : { role: m.role, content: m.content }
    ));
    uiLog = (saved.uiLog || []).map(e => (e.kind === 'user' ? { ...e, attachments: mapAtts(e.attachments) } : e));

    welcomeBox.classList.add('hidden');
    for (const e of uiLog) {
        if (e.kind === 'user') {
            appendMessage('user', e.text, '', e.attachments || []);
        } else if (e.kind === 'assistant') {
            appendMessage('assistant', e.text, e.error ? 'error' : '');
        } else if (e.kind === 'tool') {
            const card = appendToolCard(e.name, {});
            card.finishStatic(e.ok !== false, e.summary, e.argsText);
        }
    }
    chatReady = true;
    scrollToBottom();
}

async function loadChatForProject(projectKeyPath) {
    if (chatLoading) return;
    chatLoading = true;
    try {
        chatProjectKey = projectKeyPath;
        const saved = loadLatestSessionForProject(projectKeyPath);
        await applySavedSession(saved);
    } finally {
        chatLoading = false;
    }
}

function startNewConversation() {
    if (isBusy) return;
    currentSessionId = createSessionId();
    history = [];
    uiLog = [];
    resetCliSessions();
    pendingAttachments = [];
    renderAttachmentBar();
    chatArea.innerHTML = '';
    chatArea.appendChild(welcomeBox);
    welcomeBox.classList.remove('hidden');
    chatReady = true;
}

function formatHistoryTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderHistoryModalList() {
    if (!historyList) return;
    const q = (historySearchInput ? historySearchInput.value : '').trim().toLowerCase();
    const onlyCur = !!(historyOnlyCurrent && historyOnlyCurrent.checked);
    const sessions = listSessions(onlyCur ? chatProjectKey : null).filter(s => {
        if (!q) return true;
        return s.title.toLowerCase().includes(q) || s.projectName.toLowerCase().includes(q);
    });

    historyList.innerHTML = '';
    if (sessions.length === 0) {
        historyList.innerHTML = '<div class="history-empty">暂无历史对话记录</div>';
        return;
    }

    for (const s of sessions) {
        const row = document.createElement('div');
        row.className = `history-item${s.id === currentSessionId ? ' active' : ''}`;

        const main = document.createElement('div');
        main.className = 'history-item-main';
        const tag = s.id === currentSessionId ? ' [当前]' : '';
        main.innerHTML =
            `<div class="history-item-title">${escapeHtml(s.title)}${tag}</div>` +
            `<div class="history-item-meta">${escapeHtml(s.projectName)} · ${s.messageCount} 条消息 · ${formatHistoryTime(s.updatedAt)}</div>`;

        const delBtn = document.createElement('button');
        delBtn.className = 'history-del-btn';
        delBtn.textContent = '删除';
        delBtn.title = '删除此条历史记录';
        delBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            deleteSession(s.id);
            if (s.id === currentSessionId) startNewConversation();
            renderHistoryModalList();
        });

        row.addEventListener('click', async () => {
            if (isBusy) return;
            const loaded = loadSession(s.id);
            if (loaded) {
                await applySavedSession(loaded);
            }
            historyModal.classList.add('hidden');
        });

        row.appendChild(main);
        row.appendChild(delBtn);
        historyList.appendChild(row);
    }
}

function openHistoryModal() {
    if (isBusy || !historyModal) return;
    renderHistoryModalList();
    historyModal.classList.remove('hidden');
    if (historySearchInput) historySearchInput.focus();
}

async function refreshCompStatus() {
    if (!cepBridge.isInsideAE()) {
        compStatus.textContent = 'AE: 独立预览模式';
        if (!chatReady && !chatLoading) await loadChatForProject('__standalone__');
        return;
    }
    try {
        const res = await cepBridge.callHost('projectOverview', {});
        if (res.ok && res.activeComp) {
            const c = res.activeComp;
            compStatus.textContent = `合成: ${c.name} (${c.width}×${c.height} · ${c.numLayers} 层)`;
        } else if (res.ok) {
            compStatus.textContent = `AE ${res.aeVersion} · 未选中合成`;
        }
        if (res.ok && !chatLoading) {
            const key = res.projectPath || '__unsaved__';
            if (!chatReady) {
                if (history.length > 0 || isBusy) {
                    chatProjectKey = key;
                    chatReady = true;
                } else {
                    await loadChatForProject(key);
                }
            } else if (key !== chatProjectKey && !isBusy) {
                persistChat();
                await loadChatForProject(key);
            }
        }
    } catch (_) {
        compStatus.textContent = 'AE: 等待就绪';
    }
}

function setBusy(busy) {
    isBusy = busy;
    sendBtn.classList.toggle('hidden', busy);
    stopBtn.classList.toggle('hidden', !busy);
    promptInput.disabled = busy;
    attachBtn.disabled = busy;
}

async function sendPrompt(text) {
    const trimmed = String(text || '').trim();
    if ((!trimmed && pendingAttachments.length === 0) || isBusy) return;

    settings = loadSettings();
    syncHeaderUI();

    const turnAttachments = [...pendingAttachments];
    const effectiveText = trimmed || '请查看我添加的参考文件。';

    promptInput.value = '';
    pendingAttachments = [];
    renderAttachmentBar();

    appendMessage('user', trimmed, '', turnAttachments);
    history.push({ role: 'user', content: effectiveText, attachments: turnAttachments });
    uiLog.push({ kind: 'user', text: trimmed, attachments: turnAttachments });
    persistChat();

    setBusy(true);
    activeAbort = new AbortController();
    const pendingCards = new Map();
    const toolLogEntries = new Map();
    const streamBubbles = new Map();
    let streamedAnyText = false;
    const activityBar = createLiveActivityBar();

    const getOrCreateStreamBubble = (stepKey) => {
        if (streamBubbles.has(stepKey)) return streamBubbles.get(stepKey);
        const created = appendMessage('assistant', '');
        const logEntry = { kind: 'assistant', text: '' };
        uiLog.push(logEntry);
        const state = { rawText: '', bubble: created.bubble, log: logEntry };
        streamBubbles.set(stepKey, state);
        return state;
    };

    try {
        const reply = await runAgentTurn(
            settings,
            history,
            {
                onTextDelta: (stepKey, delta) => {
                    streamedAnyText = true;
                    activityBar.setAction('正在生成分析与方案');
                    const entry = getOrCreateStreamBubble(stepKey);
                    entry.rawText += delta;
                    entry.log.text = entry.rawText;
                    if (entry.bubble) {
                        entry.bubble.innerHTML = formatSimpleMarkdown(entry.rawText);
                    }
                    scrollToBottom();
                },
                onTextBlock: (stepKey, fullBlockText) => {
                    streamedAnyText = true;
                    activityBar.setAction('正在执行下一步');
                    const entry = getOrCreateStreamBubble(stepKey);
                    entry.rawText = fullBlockText;
                    entry.log.text = entry.rawText;
                    if (entry.bubble) {
                        entry.bubble.innerHTML = formatSimpleMarkdown(entry.rawText);
                    }
                    scrollToBottom();
                },
                onCliStep: (stepId, toolLabel, summaryText) => {
                    const meta = TOOL_LABELS[toolLabel] || { icon: '👁', title: toolLabel };
                    activityBar.setAction(`正在${meta.title}`);
                    const card = appendToolCard(toolLabel, { summary: summaryText || toolLabel });
                    card.finish({ ok: true });
                    uiLog.push({ kind: 'tool', name: toolLabel, args: { summary: summaryText || toolLabel }, ok: true, summary: '' });
                },
                onToolStart: (callId, name, args) => {
                    const meta = TOOL_LABELS[name] || { title: name };
                    activityBar.setAction(`正在${meta.title}`);
                    pendingCards.set(callId, appendToolCard(name, args));
                    const logEntry = { kind: 'tool', name, args, ok: null, summary: '' };
                    uiLog.push(logEntry);
                    toolLogEntries.set(callId, logEntry);
                },
                onToolEnd: (callId, name, args, res) => {
                    const card = pendingCards.get(callId);
                    if (card) {
                        card.finish(res);
                        pendingCards.delete(callId);
                    }
                    const le = toolLogEntries.get(callId);
                    if (le) {
                        le.ok = !(res && res.ok === false);
                        le.summary = summarizeToolResult(name, args || {}, res);
                    }
                    activityBar.setAction('AI 正在对比画面与继续思考');
                    refreshCompStatus();
                },
                onSessionUpdate: () => persistChat(),
                confirmScript: askScriptConfirmation
            },
            activeAbort.signal
        );
        history.push({ role: 'assistant', content: reply });
        if (!streamedAnyText && reply) {
            appendMessage('assistant', reply);
            uiLog.push({ kind: 'assistant', text: reply });
        }
        refreshCompStatus();
    } catch (err) {
        if (err.name === 'AbortError') {
            appendMessage('assistant', '已停止本次生成。');
            uiLog.push({ kind: 'assistant', text: '已停止本次生成。' });
        } else {
            appendMessage('assistant', `出错了：${err.message}`, 'error');
            uiLog.push({ kind: 'assistant', text: `出错了：${err.message}`, error: true });
        }
    } finally {
        activityBar.destroy();
        activeAbort = null;
        setBusy(false);
        persistChat();
        promptInput.focus();
    }
}

// Event bindings
sendBtn.addEventListener('click', () => sendPrompt(promptInput.value));
stopBtn.addEventListener('click', () => { if (activeAbort) activeAbort.abort(); });

promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendPrompt(promptInput.value);
    }
});

newChatBtn.addEventListener('click', () => {
    startNewConversation();
});

if (historyBtn) {
    historyBtn.addEventListener('click', openHistoryModal);
}
if (closeHistoryBtn) {
    closeHistoryBtn.addEventListener('click', () => historyModal.classList.add('hidden'));
}
if (historyCloseFooterBtn) {
    historyCloseFooterBtn.addEventListener('click', () => historyModal.classList.add('hidden'));
}
if (historyNewChatBtn) {
    historyNewChatBtn.addEventListener('click', () => {
        startNewConversation();
        historyModal.classList.add('hidden');
    });
}
if (historySearchInput) {
    historySearchInput.addEventListener('input', renderHistoryModalList);
}
if (historyOnlyCurrent) {
    historyOnlyCurrent.addEventListener('change', renderHistoryModalList);
}
if (historyModal) {
    historyModal.addEventListener('click', (e) => {
        if (e.target === historyModal) historyModal.classList.add('hidden');
    });
}

settingsBtn.addEventListener('click', () => {
    if (cepBridge.isInsideAE()) {
        cepBridge.openExtension('com.openae.copilot.settings');
    } else {
        window.open('./settings.html', '_blank', 'width=680,height=640');
    }
});

providerSelect.addEventListener('change', () => {
    settings.activeProvider = providerSelect.value;
    settings = saveSettings(settings);
    syncHeaderUI();
});

modelSelect.addEventListener('change', () => {
    const active = settings.activeProvider || 'gemini-cli';
    if (!settings.providers[active]) settings.providers[active] = {};
    settings.providers[active].model = modelSelect.value;
    settings = saveSettings(settings);
});

document.querySelectorAll('.chip').forEach(btn => {
    btn.addEventListener('click', () => sendPrompt(btn.dataset.prompt));
});

cepBridge.addEventListener('com.openae.copilot.settingsUpdated', () => {
    settings = loadSettings();
    syncHeaderUI();
    syncMcpServer();
});

let lastSettingsMtime = 0;
function watchSettingsFile() {
    try {
        if (fs.existsSync(SETTINGS_FILE)) {
            const mt = fs.statSync(SETTINGS_FILE).mtimeMs;
            if (lastSettingsMtime && mt !== lastSettingsMtime) {
                settings = loadSettings();
                syncHeaderUI();
                syncMcpServer();
            }
            lastSettingsMtime = mt;
        }
    } catch (_) {}
}

// Boot
syncHeaderUI();
syncMcpServer();
refreshCompStatus();
watchSettingsFile();
// Background auto-sync live `agy models` catalog on startup so new models (e.g. Helium) appear automatically!
(async () => {
    try {
        const { fetchLiveModels } = require('../core/models');
        await fetchLiveModels('gemini-cli', settings.providers?.['gemini-cli'] || {});
        syncHeaderUI();
    } catch (_) {}
})();
setInterval(refreshCompStatus, 5000);
setInterval(watchSettingsFile, 1200);
