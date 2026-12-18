/**
 * OpenAE Copilot — Settings Window Controller
 * Model Dropdown Selectors + Live Model Fetching + OAuth Login + Auto-sync
 */

const cepRequire = (typeof window !== 'undefined' && window.cep_node && window.cep_node.require)
    ? window.cep_node.require
    : require;

const path = cepRequire('path');
const cepBridge = cepRequire(path.join(__dirname, 'src', 'bridge', 'cepBridge.js'));
const {
    CLI_PACKAGES,
    loadSettings,
    saveSettings,
    checkCliAuthStatus,
    installCliPackage,
    startCliLoginSession,
    logoutCli
} = cepRequire(path.join(__dirname, 'src', 'core', 'settings.js'));
const { testConnection, testMediaApi } = cepRequire(path.join(__dirname, 'src', 'core', 'providers.js'));
const {
    getModelsForProvider,
    getImageModelsForProvider,
    fetchLiveModels
} = cepRequire(path.join(__dirname, 'src', 'core', 'models.js'));

const $ = (id) => document.getElementById(id);
const statusMsg = $('statusMsg');
const activeLogins = new Map();

const ALL_PROVIDERS = ['claude-cli', 'codex-cli', 'gemini-cli', 'openrouter', 'openai', 'anthropic', 'gemini', 'custom'];
const CUSTOM_SENTINEL = '__custom__';

function setStatus(text, color = '') {
    statusMsg.textContent = text;
    statusMsg.style.color = color || '';
}

function populateSelectWithCustom(selectEl, customInputEl, options, currentVal) {
    selectEl.innerHTML = '';
    const val = currentVal === undefined || currentVal === null ? '' : String(currentVal);
    let matched = false;

    for (const opt of options) {
        const o = document.createElement('option');
        o.value = opt.id;
        o.textContent = opt.label;
        if (opt.id === val) matched = true;
        selectEl.appendChild(o);
    }

    const customOpt = document.createElement('option');
    customOpt.value = CUSTOM_SENTINEL;
    customOpt.textContent = '✏️ 自定义输入模型 ID…';
    selectEl.appendChild(customOpt);

    if (matched) {
        selectEl.value = val;
        customInputEl.classList.add('hidden');
        customInputEl.value = '';
    } else if (val !== '') {
        selectEl.value = CUSTOM_SENTINEL;
        customInputEl.classList.remove('hidden');
        customInputEl.value = val;
    } else if (options.length > 0) {
        selectEl.value = options[0].id;
        customInputEl.classList.add('hidden');
        customInputEl.value = '';
    }
}

function readSelectWithCustom(selectEl, customInputEl) {
    if (selectEl.value === CUSTOM_SENTINEL) {
        return customInputEl.value.trim();
    }
    return selectEl.value;
}

function renderProviderModelSelect(providerId, currentVal) {
    const selectEl = $(`select_model_${providerId}`);
    const customEl = $(`custom_model_${providerId}`);
    if (!selectEl || !customEl) return;
    const list = getModelsForProvider(providerId);
    populateSelectWithCustom(selectEl, customEl, list, currentVal);
}

function renderImageModelSelect(imageProvider, currentVal) {
    const list = getImageModelsForProvider(imageProvider);
    populateSelectWithCustom($('select_imageGenModel'), $('custom_imageGenModel'), list, currentVal);
}

function updateMcpPreview() {
    const port = Number($('mcp_port').value) || 48912;
    $('mcpConfigPreview').value = JSON.stringify({
        mcpServers: {
            'openae-copilot': {
                type: 'http',
                url: `http://127.0.0.1:${port}/mcp`
            }
        }
    }, null, 2);
}

function getCliBinInput(cliType) {
    if (cliType === 'claude-cli') return $('claudeCli_binaryPath').value.trim() || 'claude';
    if (cliType === 'codex-cli') return $('codexCli_binaryPath').value.trim() || 'codex';
    if (cliType === 'gemini-cli') return $('geminiCli_binaryPath').value.trim() || 'agy';
    return '';
}

function refreshDefaultButtons() {
    const active = $('activeProvider').value;
    document.querySelectorAll('.cli-use-btn').forEach(btn => {
        const isCurrent = btn.dataset.cli === active;
        btn.textContent = isCurrent ? '✓ 当前默认' : '设为默认';
        btn.style.borderColor = isCurrent ? '#22c55e' : '';
        btn.style.color = isCurrent ? '#22c55e' : '';
    });
}

function refreshCliBadge(cliType) {
    const dot = $(`dot_${cliType}`);
    const txt = $(`txt_${cliType}`);
    if (!dot || !txt) return null;
    const status = checkCliAuthStatus(cliType, getCliBinInput(cliType));
    if (!status.installed) {
        dot.classList.remove('online');
        dot.style.background = '#71717a';
        txt.textContent = '未安装';
    } else if (!status.loggedIn) {
        dot.classList.remove('online');
        dot.style.background = '#f59e0b';
        txt.textContent = '已安装 · 未登录';
    } else {
        dot.classList.add('online');
        dot.style.background = '#22c55e';
        txt.textContent = status.account ? `已登录 (${status.account})` : '已登录';
    }
    return status;
}

function refreshAllCliBadges() {
    refreshCliBadge('claude-cli');
    refreshCliBadge('codex-cli');
    refreshCliBadge('gemini-cli');
}

function persistAndSync(toastMsg) {
    const next = collectForm();
    saveSettings(next);
    refreshDefaultButtons();
    cepBridge.dispatchEvent('com.openae.copilot.settingsUpdated', { ts: Date.now() });
    if (toastMsg) setStatus(toastMsg, '#22c55e');
}

function hydrateForm(s) {
    $('activeProvider').value = s.activeProvider || 'gemini-cli';

    $('claudeCli_binaryPath').value = s.providers['claude-cli'].binaryPath || 'claude';
    $('codexCli_binaryPath').value = s.providers['codex-cli'].binaryPath || 'codex';
    $('geminiCli_binaryPath').value = s.providers['gemini-cli'].binaryPath || 'agy';

    $('openrouter_apiKey').value = s.providers.openrouter.apiKey || '';
    $('openrouter_baseUrl').value = s.providers.openrouter.baseUrl || '';

    $('openai_apiKey').value = s.providers.openai.apiKey || '';
    $('openai_baseUrl').value = s.providers.openai.baseUrl || '';

    $('anthropic_apiKey').value = s.providers.anthropic.apiKey || '';
    $('anthropic_baseUrl').value = s.providers.anthropic.baseUrl || '';

    $('gemini_apiKey').value = s.providers.gemini.apiKey || '';
    $('gemini_baseUrl').value = s.providers.gemini.baseUrl || '';

    $('custom_apiKey').value = s.providers.custom.apiKey || '';
    $('custom_baseUrl').value = s.providers.custom.baseUrl || '';

    for (const p of ALL_PROVIDERS) {
        renderProviderModelSelect(p, s.providers[p]?.model ?? '');
    }

    $('media_elevenLabsApiKey').value = s.media.elevenLabsApiKey || '';
    $('media_pexelsApiKey').value = s.media.pexelsApiKey || '';
    $('media_pixabayApiKey').value = s.media.pixabayApiKey || '';
    $('media_imageGenProvider').value = s.media.imageGenProvider || 'openrouter';
    renderImageModelSelect($('media_imageGenProvider').value, s.media.imageGenModel || '');

    $('mcp_enabled').value = String(s.mcp.enabled !== false);
    $('mcp_port').value = s.mcp.port || 48912;

    $('general_securityMode').value = s.general.securityMode || 'auto';
    $('general_language').value = s.general.language || 'zh';
    $('general_customInstructions').value = s.general.customInstructions || '';

    updateMcpPreview();
    refreshDefaultButtons();
    refreshAllCliBadges();
}

function readProviderModel(providerId) {
    return readSelectWithCustom($(`select_model_${providerId}`), $(`custom_model_${providerId}`));
}

function collectForm() {
    return {
        activeProvider: $('activeProvider').value,
        providers: {
            'claude-cli': {
                binaryPath: $('claudeCli_binaryPath').value.trim() || 'claude',
                model: readProviderModel('claude-cli')
            },
            'codex-cli': {
                binaryPath: $('codexCli_binaryPath').value.trim() || 'codex',
                model: readProviderModel('codex-cli')
            },
            'gemini-cli': {
                binaryPath: $('geminiCli_binaryPath').value.trim() || 'agy',
                model: readProviderModel('gemini-cli')
            },
            openrouter: {
                apiKey: $('openrouter_apiKey').value.trim(),
                baseUrl: $('openrouter_baseUrl').value.trim(),
                model: readProviderModel('openrouter')
            },
            openai: {
                apiKey: $('openai_apiKey').value.trim(),
                baseUrl: $('openai_baseUrl').value.trim(),
                model: readProviderModel('openai')
            },
            anthropic: {
                apiKey: $('anthropic_apiKey').value.trim(),
                baseUrl: $('anthropic_baseUrl').value.trim(),
                model: readProviderModel('anthropic')
            },
            gemini: {
                apiKey: $('gemini_apiKey').value.trim(),
                baseUrl: $('gemini_baseUrl').value.trim(),
                model: readProviderModel('gemini')
            },
            custom: {
                apiKey: $('custom_apiKey').value.trim(),
                baseUrl: $('custom_baseUrl').value.trim(),
                model: readProviderModel('custom')
            }
        },
        media: {
            elevenLabsApiKey: $('media_elevenLabsApiKey').value.trim(),
            pexelsApiKey: $('media_pexelsApiKey').value.trim(),
            pixabayApiKey: $('media_pixabayApiKey').value.trim(),
            imageGenProvider: $('media_imageGenProvider').value,
            imageGenModel: readSelectWithCustom($('select_imageGenModel'), $('custom_imageGenModel'))
        },
        mcp: {
            enabled: $('mcp_enabled').value === 'true',
            port: Number($('mcp_port').value) || 48912
        },
        general: {
            securityMode: $('general_securityMode').value,
            language: $('general_language').value,
            customInstructions: $('general_customInstructions').value
        }
    };
}

// Tabs
document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        $(`tab-${btn.dataset.tab}`).classList.add('active');
    });
});

// Model dropdown change -> toggle custom input & auto-save immediately
for (const p of ALL_PROVIDERS) {
    const sel = $(`select_model_${p}`);
    const cust = $(`custom_model_${p}`);
    sel.addEventListener('change', () => {
        if (sel.value === CUSTOM_SENTINEL) {
            cust.classList.remove('hidden');
            cust.focus();
        } else {
            cust.classList.add('hidden');
            persistAndSync(`✓ 已更新 ${p} 模型为 ${sel.options[sel.selectedIndex].text}`);
        }
    });
    cust.addEventListener('change', () => persistAndSync(`✓ 已保存自定义模型: ${cust.value.trim()}`));
}

// Image Gen provider & model dropdowns
$('media_imageGenProvider').addEventListener('change', () => {
    renderImageModelSelect($('media_imageGenProvider').value, '');
    persistAndSync('✓ 已更新生图服务商');
});

$('select_imageGenModel').addEventListener('change', () => {
    const sel = $('select_imageGenModel');
    const cust = $('custom_imageGenModel');
    if (sel.value === CUSTOM_SENTINEL) {
        cust.classList.remove('hidden');
        cust.focus();
    } else {
        cust.classList.add('hidden');
        persistAndSync(`✓ 已更新生图模型为 ${sel.options[sel.selectedIndex].text}`);
    }
});

// Fetch live models button
document.querySelectorAll('.fetch-models-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const providerId = btn.dataset.provider;
        const form = collectForm();
        const prevVal = form.providers[providerId]?.model ?? '';
        btn.disabled = true;
        setStatus(`正在拉取 ${providerId} 可用模型列表…`, '#4f8cff');
        try {
            const list = await fetchLiveModels(providerId, form.providers[providerId]);
            populateSelectWithCustom($(`select_model_${providerId}`), $(`custom_model_${providerId}`), list, prevVal);
            persistAndSync(`✓ 已拉取并更新 ${list.length} 个可用模型！`);
        } catch (err) {
            setStatus(`✕ 拉取模型失败: ${err.message}`, '#ef4444');
        } finally {
            btn.disabled = false;
        }
    });
});

// Active provider dropdown auto-saves immediately
$('activeProvider').addEventListener('change', () => {
    persistAndSync(`✓ 已切换默认引擎为 ${$('activeProvider').options[$('activeProvider').selectedIndex].text}`);
});

// CLI One-click Install
document.querySelectorAll('.cli-install-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const cli = btn.dataset.cli;
        const label = CLI_PACKAGES[cli]?.label || cli;
        btn.disabled = true;
        setStatus(`正在安装 ${label}，请稍候…`, '#f59e0b');
        try {
            await installCliPackage(cli);
            refreshCliBadge(cli);
            setStatus(`✓ ${label} 安装完成！现在请点击「登录账号」在浏览器完成授权。`, '#22c55e');
        } catch (err) {
            setStatus(`✕ ${err.message}`, '#ef4444');
        } finally {
            btn.disabled = false;
        }
    });
});

// CLI One-click Async Browser OAuth Login
document.querySelectorAll('.cli-login-btn').forEach(btn => {
    const origText = btn.textContent;
    btn.addEventListener('click', async () => {
        const cli = btn.dataset.cli;
        const label = CLI_PACKAGES[cli]?.label || cli;

        if (activeLogins.has(cli)) {
            activeLogins.get(cli).cancel();
            activeLogins.delete(cli);
            btn.textContent = origText;
            setStatus(`已取消 ${label} 登录。`, '#a1a1aa');
            return;
        }

        const cur = checkCliAuthStatus(cli, getCliBinInput(cli));
        if (!cur.installed) {
            setStatus(`尚未安装 ${label}，请先点击左侧「一键安装」。`, '#f59e0b');
            return;
        }

        try {
            const session = startCliLoginSession(cli, getCliBinInput(cli));
            activeLogins.set(cli, session);
            btn.textContent = '等待浏览器授权… (取消)';
            setStatus(`已为你打开浏览器登录 ${label}，完成网页授权后会自动刷新状态…`, '#4f8cff');

            const res = await session.promise;
            activeLogins.delete(cli);
            btn.textContent = origText;

            const updated = refreshCliBadge(cli);
            if (updated && updated.loggedIn) {
                $('activeProvider').value = cli;
                persistAndSync(`✓ ${label} 登录成功${updated.account ? ` (${updated.account})` : ''}，已自动设为当前默认引擎！`);
            } else if (res.ok) {
                setStatus('✓ 浏览器授权已完成，当前状态已刷新。', '#22c55e');
            }
        } catch (err) {
            activeLogins.delete(cli);
            btn.textContent = origText;
            refreshCliBadge(cli);
            setStatus(`✕ ${err.message}`, '#ef4444');
        }
    });
});

// Set as Default
document.querySelectorAll('.cli-use-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const targetProvider = btn.dataset.cli;
        $('activeProvider').value = targetProvider;
        persistAndSync(`✓ 已将 ${targetProvider} 设为当前默认引擎，主聊天面板已同步更新！`);
    });
});

// CLI Refresh Status
document.querySelectorAll('.cli-refresh-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const cli = btn.dataset.cli;
        const label = CLI_PACKAGES[cli]?.label || cli;
        const st = refreshCliBadge(cli);
        if (!st || !st.installed) {
            setStatus(`${label}: 尚未安装`, '#f59e0b');
        } else if (!st.loggedIn) {
            setStatus(`${label}: 已安装 (${st.path})，但尚未登录账号`, '#f59e0b');
        } else {
            const curActive = $('activeProvider').value;
            const form = collectForm();
            if (['openrouter', 'openai', 'anthropic', 'gemini'].includes(curActive) && !form.providers[curActive]?.apiKey) {
                $('activeProvider').value = cli;
                persistAndSync(`✓ ${label} 已登录${st.account ? ` (${st.account})` : ''}，已自动切换为默认引擎！`);
            } else {
                setStatus(`✓ ${label} 已登录${st.account ? ` (${st.account})` : ''}`, '#22c55e');
            }
        }
    });
});

// CLI Logout
document.querySelectorAll('.cli-logout-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const cli = btn.dataset.cli;
        const label = CLI_PACKAGES[cli]?.label || cli;
        const res = logoutCli(cli, getCliBinInput(cli));
        refreshCliBadge(cli);
        setStatus(res.ok ? `已退出 ${label} 登录。` : `退出失败: ${res.error}`, res.ok ? '#22c55e' : '#ef4444');
    });
});

// API Key Test buttons
document.querySelectorAll('.test-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const providerId = btn.dataset.provider;
        const form = collectForm();
        btn.disabled = true;
        setStatus(`正在测试 ${providerId}…`, '#4f8cff');
        try {
            const res = await testConnection(providerId, form.providers[providerId]);
            setStatus((res.ok ? '✓ ' : '✕ ') + res.message, res.ok ? '#22c55e' : '#ef4444');
        } catch (err) {
            setStatus(`✕ 测试异常: ${err.message}`, '#ef4444');
        } finally {
            btn.disabled = false;
        }
    });
});

// Media API Key Test buttons
document.querySelectorAll('.media-test-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const kind = btn.dataset.media;
        const keyMap = {
            elevenlabs: $('media_elevenLabsApiKey').value,
            pexels: $('media_pexelsApiKey').value,
            pixabay: $('media_pixabayApiKey').value
        };
        btn.disabled = true;
        setStatus(`正在验证 ${kind} API Key…`, '#4f8cff');
        try {
            const res = await testMediaApi(kind, keyMap[kind]);
            setStatus((res.ok ? '✓ ' : '✕ ') + res.message, res.ok ? '#22c55e' : '#ef4444');
        } catch (err) {
            setStatus(`✕ 验证异常: ${err.message}`, '#ef4444');
        } finally {
            btn.disabled = false;
        }
    });
});

$('mcp_port').addEventListener('input', updateMcpPreview);

$('copyMcpBtn').addEventListener('click', () => {
    $('mcpConfigPreview').select();
    document.execCommand('copy');
    setStatus('✓ 已复制 MCP 配置 JSON', '#22c55e');
});

$('saveBtn').addEventListener('click', () => {
    persistAndSync('✓ 设置已保存并同步到主面板');
});

$('closeBtn').addEventListener('click', () => {
    if (cepBridge.isInsideAE()) {
        cepBridge.closeExtension();
    } else {
        window.close();
    }
});

hydrateForm(loadSettings());
