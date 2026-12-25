/**
 * OpenAE Copilot — Unified Model Catalog & Live Model Fetcher
 * Provides curated model dropdown options for all 8 AI providers + Image Generation,
 * plus live dynamic model fetching (`agy models` & REST `/models`) cached locally.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { CONFIG_DIR, detectCliBinary, runCliSync } = require('./settings');

const CACHE_FILE = path.join(CONFIG_DIR, 'models-cache.json');

const PRESET_MODELS = {
    'gemini-cli': [
        { id: '', label: '默认模型（自动匹配账号额度）' },
        { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
        { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' },
        { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
        { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
        { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
        { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
        { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
        { id: 'gemini-helium-high', label: 'Gemini Helium (High)' },
        { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)' },
        { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
        { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
        { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)' },
        { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini Hydrogen (XHigh)' },
        { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)' },
        { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
        { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
        { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
        { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
        { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
        { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
        { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
        { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
        { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' }
    ],
    'claude-cli': [
        { id: '', label: '默认模型（CLI 自动选择）' },
        { id: 'sonnet', label: 'Claude Sonnet（推荐 · 自动最新）' },
        { id: 'opus', label: 'Claude Opus（最强推理 · 自动最新）' },
        { id: 'haiku', label: 'Claude Haiku（极速响应 · 自动最新）' },
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
        { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
        { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
        { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' }
    ],
    'codex-cli': [
        { id: '', label: '默认模型（CLI 自动选择最新）' },
        { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol（推荐主力）' },
        { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra（最强旗舰）' },
        { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra（前沿旗舰）' },
        { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra（视觉/均衡）' },
        { id: 'gpt-6-luna', label: 'GPT-6 Luna（极速省额度）' },
        { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna（轻量省额度）' }
    ],
    openrouter: [
        { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4 (Anthropic)' },
        { id: 'anthropic/claude-opus-4', label: 'Claude Opus 4 (Anthropic)' },
        { id: 'google/gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview (Google)' },
        { id: 'google/gemini-3-flash-preview', label: 'Gemini 3 Flash Preview (Google)' },
        { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro (Google)' },
        { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash (Google)' },
        { id: 'openai/gpt-5', label: 'GPT-5 (OpenAI)' },
        { id: 'openai/gpt-5-mini', label: 'GPT-5 Mini (OpenAI)' },
        { id: 'deepseek/deepseek-chat', label: 'DeepSeek V3 / Chat' },
        { id: 'deepseek/deepseek-r1', label: 'DeepSeek R1' },
        { id: 'x-ai/grok-4.1-fast', label: 'Grok 4.1 Fast (xAI)' },
        { id: 'qwen/qwen-2.5-coder-32b-instruct', label: 'Qwen 2.5 Coder 32B' }
    ],
    openai: [
        { id: 'gpt-5', label: 'GPT-5（主力旗舰）' },
        { id: 'gpt-5-mini', label: 'GPT-5 Mini（高性价比）' },
        { id: 'gpt-5-nano', label: 'GPT-5 Nano（极速轻量）' },
        { id: 'gpt-4.1', label: 'GPT-4.1' },
        { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
        { id: 'o4-mini', label: 'o4-mini（推理）' },
        { id: 'gpt-4o', label: 'GPT-4o' }
    ],
    anthropic: [
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
        { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
        { id: 'claude-opus-4-20250514', label: 'Claude Opus 4' },
        { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
        { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' }
    ],
    gemini: [
        { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' },
        { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
        { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' }
    ],
    custom: [
        { id: 'deepseek-chat', label: 'DeepSeek Chat (V3)' },
        { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner (R1)' },
        { id: 'qwen2.5-coder:14b', label: 'Ollama · Qwen 2.5 Coder 14B' },
        { id: 'qwen2.5-coder:32b', label: 'Ollama · Qwen 2.5 Coder 32B' },
        { id: 'qwen3:32b', label: 'Ollama · Qwen 3 32B' },
        { id: 'llama3.3:70b', label: 'Ollama · Llama 3.3 70B' },
        { id: 'gpt-5', label: '中转 · GPT-5' },
        { id: 'claude-sonnet-4-20250514', label: '中转 · Claude Sonnet 4' },
        { id: 'gemini-2.5-pro', label: '中转 · Gemini 2.5 Pro' }
    ]
};

const IMAGE_GEN_MODELS = {
    openrouter: [
        { id: 'google/gemini-3.1-flash-image-preview', label: 'Gemini 3.1 Flash Image (Nano Banana 2)' },
        { id: 'google/gemini-2.5-flash-image-preview', label: 'Gemini 2.5 Flash Image (Nano Banana)' },
        { id: 'openai/gpt-image-1', label: 'OpenAI GPT Image 1' }
    ],
    openai: [
        { id: 'gpt-image-1', label: 'GPT Image 1（推荐）' },
        { id: 'dall-e-3', label: 'DALL·E 3' }
    ]
};

function loadModelCache() {
    try {
        if (fs.existsSync(CACHE_FILE)) {
            return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {};
        }
    } catch (_) {}
    return {};
}

function saveModelCache(providerId, list) {
    try {
        if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
        const cache = loadModelCache();
        cache[providerId] = list;
        fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), 'utf8');
    } catch (_) {}
}

function readCodexLocalModels() {
    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const candidates = [
        path.join(codexHome, 'models_cache.json'),
        path.join(codexHome, 'models.json')
    ];
    for (const file of candidates) {
        if (!fs.existsSync(file)) continue;
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            const rawList = Array.isArray(data) ? data : (Array.isArray(data?.models) ? data.models : []);
            const sortable = [];
            rawList.forEach((item, idx) => {
                if (!item || typeof item !== 'object') return;
                const vis = String(item.visibility || 'list').toLowerCase();
                if (vis === 'hide' || vis === 'none' || vis === 'hidden') return;
                const mid = String(item.slug || item.id || item.model || '').trim();
                if (!mid) return;
                const prio = typeof item.priority === 'number' ? item.priority : (1000 + idx);
                const label = String(item.display_name || item.name || mid).trim();
                sortable.push({ prio, idx, entry: { id: mid, label: `${label}（账号已开通）` } });
            });
            if (sortable.length > 0) {
                sortable.sort((a, b) => (a.prio - b.prio) || (a.idx - b.idx));
                return sortable.map(x => x.entry);
            }
        } catch (_) {}
    }
    return [];
}

/**
 * Returns merged model options [{ id, label }] for a provider (cached live models + presets).
 */
function getModelsForProvider(providerId) {
    const cache = loadModelCache();
    let cached = Array.isArray(cache[providerId]) ? cache[providerId] : [];
    if (providerId === 'gemini-cli' && cached.length > 0) {
        const out = [{ id: '', label: '默认模型（自动匹配账号额度）' }];
        const seenIds = new Set(['']);
        for (const item of cached) {
            if (item.id && !seenIds.has(item.id)) {
                seenIds.add(item.id);
                out.push(item);
            }
        }
        return out;
    }
    if (providerId === 'codex-cli') {
        const localCodex = readCodexLocalModels();
        if (localCodex.length > 0) cached = [...localCodex, ...cached];
    }
    const presets = PRESET_MODELS[providerId] || [];

    const seen = new Set();
    const merged = [];

    // Keep empty-string default option first for CLI providers
    for (const item of presets) {
        if (item.id === '') {
            seen.add('');
            merged.push(item);
        }
    }
    for (const item of cached) {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
        }
    }
    for (const item of presets) {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
        }
    }
    return merged;
}

function getImageModelsForProvider(imageProvider) {
    return IMAGE_GEN_MODELS[imageProvider] || IMAGE_GEN_MODELS.openrouter;
}

/**
 * Dynamically fetches live available models from CLI or REST API and caches them locally.
 */
async function fetchLiveModels(providerId, cfg = {}) {
    if (providerId === 'gemini-cli') {
        const det = detectCliBinary(cfg.binaryPath || 'agy');
        if (!det.installed) throw new Error('尚未安装 agy CLI');
        const r = runCliSync(det.path, ['models'], 8000);
        const lines = (r.stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const parsed = [];
        for (const line of lines) {
            const parts = line.split('\t');
            if (parts.length >= 2 && parts[0]) {
                parsed.push({ id: parts[0].trim(), label: parts[1].trim() });
            }
        }
        if (parsed.length === 0) {
            throw new Error('未能从 agy 获取到模型列表（请确认已登录 Google 账号）');
        }
        saveModelCache(providerId, parsed);
        return getModelsForProvider(providerId);
    }

    if (providerId === 'claude-cli' || providerId === 'codex-cli') {
        // Claude Code & Codex CLI don't have a standalone `models` list subcommand; return curated aliases/models
        return getModelsForProvider(providerId);
    }

    if (providerId === 'gemini') {
        if (!cfg.apiKey) throw new Error('请先填入 Gemini API Key');
        const baseUrl = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/models?key=${encodeURIComponent(cfg.apiKey)}`);
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error?.message || `HTTP ${resp.status}`);
        const list = (data.models || [])
            .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
            .map(m => {
                const id = String(m.name || '').replace(/^models\//, '');
                return { id, label: m.displayName ? `${m.displayName} (${id})` : id };
            })
            .filter(m => m.id);
        if (list.length > 0) saveModelCache(providerId, list);
        return getModelsForProvider(providerId);
    }

    if (providerId === 'anthropic') {
        if (!cfg.apiKey) throw new Error('请先填入 Anthropic API Key');
        const baseUrl = (cfg.baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/models`, {
            headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error?.message || `HTTP ${resp.status}`);
        const list = (data.data || []).map(m => ({
            id: m.id,
            label: m.display_name ? `${m.display_name} (${m.id})` : m.id
        }));
        if (list.length > 0) saveModelCache(providerId, list);
        return getModelsForProvider(providerId);
    }

    // OpenRouter / OpenAI / Custom OpenAI-Compatible (including Ollama /v1/models)
    const baseUrl = (cfg.baseUrl || '').replace(/\/+$/, '');
    if (!baseUrl) throw new Error('请先填入 Base URL');
    const headers = {};
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const resp = await fetch(`${baseUrl}/models`, { headers });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error?.message || `HTTP ${resp.status}`);
    const rawList = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
    const list = rawList
        .map(m => ({
            id: m.id || m.name,
            label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : (m.id || m.name)
        }))
        .filter(m => m.id)
        .slice(0, 250);
    if (list.length === 0) throw new Error('接口未返回可用模型列表');
    saveModelCache(providerId, list);
    return getModelsForProvider(providerId);
}

module.exports = {
    PRESET_MODELS,
    IMAGE_GEN_MODELS,
    readCodexLocalModels,
    getModelsForProvider,
    getImageModelsForProvider,
    fetchLiveModels
};
