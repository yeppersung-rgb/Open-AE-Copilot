/**
 * OpenAE Copilot — Local Settings & CLI Account Login Manager
 * Verified native binary resolution & OAuth login flows for:
 *   1. Claude Account       -> Claude Code CLI (`claude` / `claude.exe`)
 *   2. OpenAI Account       -> OpenAI Codex CLI (`codex` / `codex.exe`)
 *   3. Google Gemini Account -> Google Antigravity CLI (`agy` / `agy.exe`)
 * Plus API Key providers (OpenRouter, OpenAI, Anthropic, Gemini, Custom) & Media APIs.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const CONFIG_DIR = path.join(os.homedir(), '.openae-copilot');
const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');

const CLI_PACKAGES = {
    'claude-cli': {
        pkg: '@anthropic-ai/claude-code',
        defaultBin: 'claude',
        label: 'Claude 账号 (Claude Code)'
    },
    'codex-cli': {
        pkg: '@openai/codex',
        defaultBin: 'codex',
        label: 'OpenAI 账号 (Codex)'
    },
    'gemini-cli': {
        pkg: 'antigravity-cli',
        defaultBin: 'agy',
        label: 'Google Gemini 账号 (Antigravity agy)'
    }
};

const DEFAULT_SETTINGS = {
    activeProvider: 'gemini-cli',
    providers: {
        'claude-cli': {
            binaryPath: 'claude',
            model: ''
        },
        'codex-cli': {
            binaryPath: 'codex',
            model: ''
        },
        'gemini-cli': {
            binaryPath: 'agy',
            model: ''
        },
        openrouter: {
            apiKey: '',
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'anthropic/claude-sonnet-4'
        },
        openai: {
            apiKey: '',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-5'
        },
        anthropic: {
            apiKey: '',
            baseUrl: 'https://api.anthropic.com/v1',
            model: 'claude-sonnet-4-20250514'
        },
        gemini: {
            apiKey: '',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            model: 'gemini-2.5-pro'
        },
        custom: {
            apiKey: '',
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'qwen2.5-coder:14b'
        }
    },
    media: {
        elevenLabsApiKey: '',
        pexelsApiKey: '',
        pixabayApiKey: '',
        imageGenProvider: 'openrouter',
        imageGenModel: 'google/gemini-2.5-flash-image-preview'
    },
    mcp: {
        enabled: true,
        port: 48912
    },
    general: {
        securityMode: 'auto', // 'auto' | 'confirm_scripts'
        customInstructions: '',
        language: 'zh'
    }
};

function deepMerge(target, source) {
    const out = Array.isArray(target) ? [...target] : { ...target };
    if (!source || typeof source !== 'object') return out;
    for (const key of Object.keys(source)) {
        const val = source[key];
        if (val && typeof val === 'object' && !Array.isArray(val) && target[key] && typeof target[key] === 'object') {
            out[key] = deepMerge(target[key], val);
        } else if (val !== undefined) {
            out[key] = val;
        }
    }
    return out;
}

function ensureConfigDir() {
    if (!fs.existsSync(CONFIG_DIR)) {
        fs.mkdirSync(CONFIG_DIR, { recursive: true });
    }
}

function readJsonSafe(filePath) {
    try {
        if (fs.existsSync(filePath)) {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
    } catch (_) {}
    return null;
}

/**
 * Safely runs a CLI binary synchronously on Windows/macOS/Linux.
 * Handles both native binaries (.exe) and npm batch wrappers (.cmd/.bat) without EINVAL or quote bugs.
 */
function runCliSync(binPath, args = [], timeoutMs = 5000) {
    const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(binPath);
    if (isWinCmd) {
        const quotedArgs = args.map(a => ((!a || /[\s"&|<>^]/.test(a)) ? `"${String(a).replace(/"/g, '""')}"` : a)).join(' ');
        const cmdLine = quotedArgs ? `""${binPath}" ${quotedArgs}"` : `""${binPath}""`;
        return spawnSync('cmd.exe', ['/d', '/s', '/c', cmdLine], {
            encoding: 'utf8',
            timeout: timeoutMs,
            windowsHide: true,
            windowsVerbatimArguments: true
        });
    }
    return spawnSync(binPath, args, {
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
        shell: false
    });
}

/**
 * Safely spawns a CLI binary asynchronously on Windows/macOS/Linux.
 */
function spawnCli(binPath, args = [], options = {}) {
    const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(binPath);
    if (isWinCmd) {
        const quotedArgs = args.map(a => ((!a || /[\s"&|<>^]/.test(a)) ? `"${String(a).replace(/"/g, '""')}"` : a)).join(' ');
        const cmdLine = quotedArgs ? `""${binPath}" ${quotedArgs}"` : `""${binPath}""`;
        return spawn('cmd.exe', ['/d', '/s', '/c', cmdLine], {
            windowsHide: true,
            windowsVerbatimArguments: true,
            ...options,
            shell: false
        });
    }
    return spawn(binPath, args, {
        windowsHide: true,
        ...options,
        shell: false
    });
}

/**
 * Resolves a CLI command or explicit path to the best executable on disk.
 * On Windows, prefers native .exe binaries first (claude.exe, codex.exe, agy.exe),
 * then .cmd/.bat wrappers, and NEVER picks extensionless POSIX shell scripts from npm/bin!
 */
function detectCliBinary(cmdName) {
    const raw = String(cmdName || '').trim();
    if (!raw) return { installed: false, path: '' };

    // If user entered a full path that exists
    if ((raw.includes('\\') || raw.includes('/')) && fs.existsSync(raw)) {
        return { installed: true, path: raw };
    }

    const home = os.homedir();
    const baseLower = path.basename(raw).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');

    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
        const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        const npmModules = path.join(appData, 'npm', 'node_modules');
        const archPkg = process.arch === 'arm64' ? 'win32-arm64' : 'win32-x64';
        const archTriple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';

        const knownExeCandidates = [];
        if (baseLower === 'agy') {
            knownExeCandidates.push(
                path.join(localAppData, 'agy', 'bin', 'agy.exe'),
                path.join(home, '.local', 'bin', 'agy.exe')
            );
        } else if (baseLower === 'claude') {
            knownExeCandidates.push(
                path.join(home, '.local', 'bin', 'claude.exe'),
                path.join(localAppData, 'Programs', 'claude', 'claude.exe'),
                path.join(npmModules, '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
                path.join(npmModules, '@anthropic-ai', `claude-code-${archPkg}`, 'claude.exe'),
                path.join(appData, 'npm', 'claude.cmd')
            );
        } else if (baseLower === 'codex') {
            knownExeCandidates.push(
                path.join(npmModules, '@openai', `codex-${archPkg}`, 'vendor', archTriple, 'bin', 'codex.exe'),
                path.join(npmModules, '@openai', 'codex', 'node_modules', '@openai', `codex-${archPkg}`, 'vendor', archTriple, 'bin', 'codex.exe'),
                path.join(npmModules, '@openai', 'codex', 'vendor', archTriple, 'bin', 'codex.exe'),
                path.join(appData, 'npm', 'codex.cmd')
            );
        }

        for (const candidate of knownExeCandidates) {
            if (fs.existsSync(candidate)) {
                return { installed: true, path: candidate };
            }
        }

        // Fallback to `where.exe`, preferring .exe > .cmd > .bat (skipping extensionless bash scripts)
        const res = spawnSync('where.exe', [raw], { encoding: 'utf8', timeout: 3000, windowsHide: true });
        if (res.status === 0 && res.stdout) {
            const lines = res.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const exeHit = lines.find(l => /\.exe$/i.test(l) && fs.existsSync(l));
            if (exeHit) return { installed: true, path: exeHit };
            const cmdHit = lines.find(l => /\.(cmd|bat)$/i.test(l) && fs.existsSync(l));
            if (cmdHit) return { installed: true, path: cmdHit };
        }
        return { installed: false, path: '' };
    }

    // macOS / Linux
    const posixCandidates = [
        path.join(home, '.local', 'bin', baseLower),
        `/opt/homebrew/bin/${baseLower}`,
        `/usr/local/bin/${baseLower}`
    ];
    for (const candidate of posixCandidates) {
        if (fs.existsSync(candidate)) return { installed: true, path: candidate };
    }
    const res = spawnSync('which', [raw], { encoding: 'utf8', timeout: 3000 });
    if (res.status === 0 && res.stdout) {
        const hit = res.stdout.split(/\r?\n/)[0].trim();
        if (hit && fs.existsSync(hit)) return { installed: true, path: hit };
    }
    return { installed: false, path: '' };
}

/**
 * Checks installation and live login status for Claude, Codex, and Antigravity (Gemini).
 */
function checkCliAuthStatus(cliType, customBin) {
    const meta = CLI_PACKAGES[cliType];
    if (!meta) return { installed: false, loggedIn: false, account: '', path: '' };
    const det = detectCliBinary(customBin || meta.defaultBin);
    if (!det.installed) {
        return { installed: false, loggedIn: false, account: '', path: '' };
    }

    const home = os.homedir();
    let loggedIn = false;
    let account = '';

    if (cliType === 'gemini-cli') {
        // Verified: `agy login --status` exits 0 when signed in and prints "Signed in as <email> (...)."
        const r = runCliSync(det.path, ['login', '--status'], 5000);
        const combined = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
        if (r.status === 0) {
            loggedIn = true;
            const emailMatch = combined.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
            if (emailMatch) account = emailMatch[0];
        }
    } else if (cliType === 'claude-cli') {
        // Verified: `claude auth status` outputs JSON: { "loggedIn": true/false, "email": "...", "subscriptionType": "..." }
        const r = runCliSync(det.path, ['auth', 'status'], 5000);
        const out = (r.stdout || '').trim();
        let parsed = null;
        try { parsed = JSON.parse(out); } catch (_) {}
        if (parsed && typeof parsed.loggedIn === 'boolean') {
            loggedIn = parsed.loggedIn;
            account = parsed.email || parsed.subscriptionType || '';
        } else {
            // Fallback to credentials file if older Claude Code version doesn't support `auth status`
            const creds = readJsonSafe(path.join(home, '.claude', '.credentials.json'));
            if (creds && creds.claudeAiOauth && creds.claudeAiOauth.accessToken) {
                loggedIn = true;
                const cfg = readJsonSafe(path.join(home, '.claude.json'));
                if (cfg && cfg.oauthAccount) {
                    account = cfg.oauthAccount.emailAddress || cfg.oauthAccount.displayName || '';
                }
            }
        }
    } else if (cliType === 'codex-cli') {
        // Verified: `codex login status` exits 0 when signed in
        const r = runCliSync(det.path, ['login', 'status'], 5000);
        const combined = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
        if (r.status === 0 && !/not\s+logged\s+in|logged\s+out|unauthenticated/i.test(combined)) {
            loggedIn = true;
            const emailMatch = combined.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
            if (emailMatch) account = emailMatch[0];
        }
        if (!loggedIn) {
            const auth = readJsonSafe(path.join(home, '.codex', 'auth.json'));
            if (auth && ((auth.tokens && (auth.tokens.access_token || auth.tokens.id_token)) || auth.OPENAI_API_KEY)) {
                loggedIn = true;
                account = auth.email || 'ChatGPT 账号';
            }
        }
    }

    return { installed: true, loggedIn, account, path: det.path };
}

function loadSettings() {
    ensureConfigDir();
    if (!fs.existsSync(SETTINGS_FILE)) {
        const initial = deepMerge(DEFAULT_SETTINGS, {});
        autoSelectLoggedInProvider(initial);
        return initial;
    }
    try {
        const raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
        const merged = deepMerge(DEFAULT_SETTINGS, JSON.parse(raw));
        // Auto-migrate deprecated gemini-cli binary name to agy
        if (merged.providers?.['gemini-cli']?.binaryPath === 'gemini') {
            merged.providers['gemini-cli'].binaryPath = 'agy';
        }
        // Clean up retired old GPT-5 slugs under codex-cli
        const retiredCodex = new Set(['gpt-5', 'gpt-5-codex', 'gpt-5.2', 'gpt-5.2-codex', 'gpt-5.3-codex', 'gpt-5.4', 'gpt-5.1-codex-mini', 'o4-mini']);
        if (retiredCodex.has(merged.providers?.['codex-cli']?.model)) {
            merged.providers['codex-cli'].model = '';
        }
        // If current activeProvider is an API provider with NO API key configured yet,
        // automatically switch to a logged-in OAuth account if one is ready!
        const active = merged.activeProvider;
        const apiProviders = ['openrouter', 'openai', 'anthropic', 'gemini'];
        if (apiProviders.includes(active) && !merged.providers?.[active]?.apiKey) {
            if (autoSelectLoggedInProvider(merged)) {
                try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8'); } catch (_) {}
            }
        }
        return merged;
    } catch (_) {
        return deepMerge(DEFAULT_SETTINGS, {});
    }
}

function autoSelectLoggedInProvider(settingsObj) {
    for (const cliId of ['gemini-cli', 'claude-cli', 'codex-cli']) {
        const bin = settingsObj.providers?.[cliId]?.binaryPath;
        const st = checkCliAuthStatus(cliId, bin);
        if (st.installed && st.loggedIn) {
            settingsObj.activeProvider = cliId;
            return true;
        }
    }
    return false;
}

function saveSettings(nextSettings) {
    ensureConfigDir();
    const merged = deepMerge(DEFAULT_SETTINGS, nextSettings);
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
    return merged;
}

function installCliPackage(cliType, onOutput) {
    const meta = CLI_PACKAGES[cliType];
    if (!meta) return Promise.reject(new Error(`未知 CLI 类型: ${cliType}`));

    if (cliType === 'gemini-cli') {
        return new Promise((resolve, reject) => {
            const cmd = process.platform === 'win32' ? 'powershell.exe' : 'bash';
            const args = process.platform === 'win32'
                ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://antigravity.google/cli/install.ps1 | iex']
                : ['-c', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'];
            const child = spawn(cmd, args, { windowsHide: true });
            let logs = '';
            child.stdout.on('data', d => { const s = d.toString(); logs += s; if (onOutput) onOutput(s); });
            child.stderr.on('data', d => { const s = d.toString(); logs += s; if (onOutput) onOutput(s); });
            child.on('error', err => reject(new Error(`无法启动 Antigravity CLI 安装器: ${err.message}`)));
            child.on('close', code => {
                if (code === 0) return resolve({ ok: true, pkg: 'antigravity-cli (agy)', logs });
                reject(new Error(`安装 Antigravity CLI (agy) 失败 (退出码 ${code}): ${logs.slice(-300)}`));
            });
        });
    }

    return new Promise((resolve, reject) => {
        const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const child = spawnCli(npmBin, ['install', '-g', `${meta.pkg}@latest`]);
        let logs = '';
        child.stdout.on('data', d => { const s = d.toString(); logs += s; if (onOutput) onOutput(s); });
        child.stderr.on('data', d => { const s = d.toString(); logs += s; if (onOutput) onOutput(s); });
        child.on('error', err => reject(new Error(`无法运行 npm: ${err.message}（请先在系统安装 Node.js）`)));
        child.on('close', code => {
            if (code === 0) return resolve({ ok: true, pkg: meta.pkg, logs });
            reject(new Error(`安装 ${meta.pkg} 失败 (退出码 ${code}): ${logs.slice(-300)}`));
        });
    });
}

/**
 * Starts the official browser OAuth login flow asynchronously and resolves when sign-in completes!
 * Returns { promise, cancel } so the UI can show a live waiting state and cancel if needed.
 */
function startCliLoginSession(cliType, customBin, onUrl) {
    const meta = CLI_PACKAGES[cliType];
    if (!meta) throw new Error(`未知 CLI 类型: ${cliType}`);
    const det = detectCliBinary(customBin || meta.defaultBin);
    if (!det.installed) {
        throw new Error(`尚未安装 ${meta.label}，请先点击「一键安装」。`);
    }

    let args = [];
    if (cliType === 'claude-cli') {
        args = ['auth', 'login'];
    } else if (cliType === 'codex-cli') {
        args = ['login'];
    } else if (cliType === 'gemini-cli') {
        args = ['login'];
    }

    const child = spawnCli(det.path, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const inspectChunk = (chunk) => {
        const text = chunk.toString();
        output += text;
        const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/);
        if (urlMatch && onUrl) onUrl(urlMatch[0]);
    };
    if (child.stdout) child.stdout.on('data', inspectChunk);
    if (child.stderr) child.stderr.on('data', inspectChunk);

    const promise = new Promise((resolve, reject) => {
        child.on('error', err => reject(new Error(`启动登录失败: ${err.message}`)));
        child.on('close', code => {
            const status = checkCliAuthStatus(cliType, customBin);
            if (status.loggedIn || code === 0) {
                resolve({ ok: true, status });
            } else {
                reject(new Error(output.trim().slice(-240) || `登录未完成 (退出码 ${code})`));
            }
        });
    });

    return {
        promise,
        cancel() {
            try { child.kill(); } catch (_) {}
        }
    };
}

// Backwards-compatible wrapper
function launchCliLogin(cliType, customBin) {
    return startCliLoginSession(cliType, customBin);
}

function logoutCli(cliType, customBin) {
    const meta = CLI_PACKAGES[cliType];
    if (!meta) return { ok: false, error: 'Unknown CLI type' };
    const det = detectCliBinary(customBin || meta.defaultBin);
    if (!det.installed) return { ok: false, error: 'CLI 未安装' };
    try {
        if (cliType === 'claude-cli') {
            runCliSync(det.path, ['auth', 'logout'], 6000);
        } else if (cliType === 'codex-cli') {
            runCliSync(det.path, ['logout'], 6000);
        } else if (cliType === 'gemini-cli') {
            runCliSync(det.path, ['logout'], 6000);
        }
        return { ok: true };
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

module.exports = {
    CONFIG_DIR,
    SETTINGS_FILE,
    CLI_PACKAGES,
    DEFAULT_SETTINGS,
    loadSettings,
    saveSettings,
    detectCliBinary,
    runCliSync,
    spawnCli,
    checkCliAuthStatus,
    installCliPackage,
    startCliLoginSession,
    launchCliLogin,
    logoutCli
};
