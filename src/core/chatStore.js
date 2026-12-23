/**
 * OpenAE Copilot — Multi-Session Chat Persistence (~/.openae-copilot/chats/sessions/)
 * Keeps multiple named conversations with full visible timeline, model history and CLI
 * session IDs. Automatically loads the latest session for the active .aep project while
 * letting users create new chats, browse all past sessions, switch back, or delete them.
 * Backward-compatible with legacy single-file chat logs.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CONFIG_DIR } = require('./settings');

const CHATS_DIR = path.join(CONFIG_DIR, 'chats');
const SESSIONS_DIR = path.join(CHATS_DIR, 'sessions');
const MAX_UI_ENTRIES = 240;
const MAX_HISTORY_ENTRIES = 60;

function keyFor(projectPath) {
    const raw = String(projectPath || '__unsaved__').toLowerCase();
    return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
}

function legacyFileFor(projectPath) {
    return path.join(CHATS_DIR, `${keyFor(projectPath)}.json`);
}

function sessionFileFor(sessionId) {
    return path.join(SESSIONS_DIR, `${sessionId}.json`);
}

function createSessionId() {
    return `sess_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function deriveTitle(history, uiLog, fallback = '新对话') {
    for (const m of (history || [])) {
        if (m && m.role === 'user' && m.content) {
            const clean = String(m.content).replace(/\s+/g, ' ').trim();
            if (clean) return clean.length > 28 ? `${clean.slice(0, 28)}…` : clean;
        }
    }
    for (const e of (uiLog || [])) {
        if (e && e.kind === 'user' && e.text) {
            const clean = String(e.text).replace(/\s+/g, ' ').trim();
            if (clean) return clean.length > 28 ? `${clean.slice(0, 28)}…` : clean;
        }
    }
    return fallback;
}

function stripAttachment(att) {
    if (!att) return null;
    return {
        id: att.id,
        name: att.name,
        ext: att.ext,
        filePath: att.filePath,
        size: att.size,
        sizeLabel: att.sizeLabel,
        mimeType: att.mimeType,
        badge: att.badge,
        isVisionImage: att.isVisionImage,
        visionMimeType: att.visionMimeType,
        isPdf: att.isPdf,
        isVideo: att.isVideo,
        storyboardPath: att.storyboardPath || null
    };
}

function stripHistory(history) {
    return (history || []).slice(-MAX_HISTORY_ENTRIES).map(m => {
        const out = { role: m.role, content: String(m.content || '') };
        if (Array.isArray(m.attachments) && m.attachments.length > 0) {
            out.attachments = m.attachments.map(stripAttachment).filter(Boolean);
        }
        return out;
    });
}

function stripUiLog(uiLog) {
    return (uiLog || []).slice(-MAX_UI_ENTRIES).map(e => {
        if (e.kind === 'user') {
            return {
                kind: 'user',
                text: e.text || '',
                attachments: (e.attachments || []).map(stripAttachment).filter(Boolean)
            };
        }
        if (e.kind === 'tool') {
            let argsText = '';
            try { argsText = JSON.stringify(e.args || {}); } catch (_) {}
            return {
                kind: 'tool',
                name: e.name,
                ok: e.ok !== false,
                summary: e.summary || '',
                argsText: argsText.length > 700 ? `${argsText.slice(0, 700)}…` : argsText
            };
        }
        return { kind: 'assistant', text: e.text || '', error: !!e.error };
    });
}

function readJsonSafe(filePath) {
    try {
        if (fs.existsSync(filePath)) {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
    } catch (_) {}
    return null;
}

function migrateLegacyIfNeeded(projectPath) {
    try {
        const legacy = legacyFileFor(projectPath);
        if (!fs.existsSync(legacy)) return null;
        const data = readJsonSafe(legacy);
        if (!data || (!Array.isArray(data.uiLog) || data.uiLog.length === 0)) return null;
        if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });
        const id = createSessionId();
        const migrated = {
            version: 2,
            id,
            title: deriveTitle(data.history, data.uiLog),
            projectPath: data.projectPath || projectPath || '__unsaved__',
            projectKey: keyFor(projectPath),
            createdAt: data.updatedAt || new Date().toISOString(),
            updatedAt: data.updatedAt || new Date().toISOString(),
            history: data.history || [],
            uiLog: data.uiLog || [],
            cliSessions: data.cliSessions || {}
        };
        fs.writeFileSync(sessionFileFor(id), JSON.stringify(migrated, null, 2), 'utf8');
        try { fs.unlinkSync(legacy); } catch (_) {}
        return migrated;
    } catch (_) {
        return null;
    }
}

function listSessions(projectPath = null) {
    try {
        if (projectPath) migrateLegacyIfNeeded(projectPath);
        if (!fs.existsSync(SESSIONS_DIR)) return [];
        const targetKey = projectPath ? keyFor(projectPath) : null;
        const files = fs.readdirSync(SESSIONS_DIR).filter(f => f.endsWith('.json'));
        const items = [];
        for (const f of files) {
            const data = readJsonSafe(path.join(SESSIONS_DIR, f));
            if (!data || !Array.isArray(data.uiLog) || data.uiLog.length === 0) continue;
            const pkey = data.projectKey || keyFor(data.projectPath);
            if (targetKey && pkey !== targetKey) continue;
            const ppath = data.projectPath || '__unsaved__';
            const projName = (ppath === '__unsaved__' || ppath === '__standalone__')
                ? '未保存工程'
                : path.basename(ppath);
            items.push({
                id: data.id || f.replace(/\.json$/, ''),
                title: data.title || deriveTitle(data.history, data.uiLog),
                projectPath: ppath,
                projectName: projName,
                projectKey: pkey,
                messageCount: (data.history || []).length,
                updatedAt: data.updatedAt || '',
                updatedMs: Date.parse(data.updatedAt || '') || 0
            });
        }
        items.sort((a, b) => b.updatedMs - a.updatedMs);
        return items;
    } catch (_) {
        return [];
    }
}

function loadSession(sessionId) {
    if (!sessionId) return null;
    return readJsonSafe(sessionFileFor(sessionId));
}

function saveSession(sessionId, projectPath, { history, uiLog, cliSessions }) {
    try {
        if (!Array.isArray(uiLog) || uiLog.length === 0) return sessionId;
        if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });
        const sid = sessionId || createSessionId();
        const existing = loadSession(sid);
        const now = new Date().toISOString();
        const data = {
            version: 2,
            id: sid,
            title: deriveTitle(history, uiLog, existing && existing.title ? existing.title : '新对话'),
            projectPath: projectPath || (existing && existing.projectPath) || '__unsaved__',
            projectKey: keyFor(projectPath || (existing && existing.projectPath) || '__unsaved__'),
            createdAt: (existing && existing.createdAt) || now,
            updatedAt: now,
            history: stripHistory(history),
            uiLog: stripUiLog(uiLog),
            cliSessions: cliSessions || {}
        };
        fs.writeFileSync(sessionFileFor(sid), JSON.stringify(data, null, 2), 'utf8');
        return sid;
    } catch (_) {
        return sessionId;
    }
}

function deleteSession(sessionId) {
    try {
        const file = sessionFileFor(sessionId);
        if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch (_) {}
}

function loadLatestSessionForProject(projectPath) {
    migrateLegacyIfNeeded(projectPath);
    const list = listSessions(projectPath);
    if (list.length === 0) return null;
    return loadSession(list[0].id);
}

// Backward-compatible wrappers
function loadChat(projectPath) {
    return loadLatestSessionForProject(projectPath);
}

function saveChat(projectPath, payload) {
    const latest = listSessions(projectPath)[0];
    return saveSession(latest ? latest.id : createSessionId(), projectPath, payload);
}

function clearChat(projectPath) {
    try {
        const legacy = legacyFileFor(projectPath);
        if (fs.existsSync(legacy)) fs.unlinkSync(legacy);
        for (const item of listSessions(projectPath)) {
            deleteSession(item.id);
        }
    } catch (_) {}
}

module.exports = {
    CHATS_DIR,
    SESSIONS_DIR,
    createSessionId,
    listSessions,
    loadSession,
    saveSession,
    deleteSession,
    loadLatestSessionForProject,
    loadChat,
    saveChat,
    clearChat
};
