/**
 * OpenAE Copilot — Per-project chat persistence (~/.openae-copilot/chats/<hash>.json)
 * Keeps the visible timeline, model history and CLI session ids so closing/reopening
 * the panel (or AE) continues the same conversation for the same .aep project.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CONFIG_DIR } = require('./settings');

const CHATS_DIR = path.join(CONFIG_DIR, 'chats');
const MAX_UI_ENTRIES = 240;
const MAX_HISTORY_ENTRIES = 60;

function keyFor(projectPath) {
    const raw = String(projectPath || '__unsaved__').toLowerCase();
    return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
}

function fileFor(projectPath) {
    return path.join(CHATS_DIR, `${keyFor(projectPath)}.json`);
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

function loadChat(projectPath) {
    try {
        const file = fileFor(projectPath);
        if (!fs.existsSync(file)) return null;
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!data || data.version !== 1) return null;
        return data;
    } catch (_) {
        return null;
    }
}

function saveChat(projectPath, { history, uiLog, cliSessions }) {
    try {
        if (!fs.existsSync(CHATS_DIR)) fs.mkdirSync(CHATS_DIR, { recursive: true });
        const data = {
            version: 1,
            projectPath: projectPath || '__unsaved__',
            updatedAt: new Date().toISOString(),
            history: stripHistory(history),
            uiLog: stripUiLog(uiLog),
            cliSessions: cliSessions || {}
        };
        fs.writeFileSync(fileFor(projectPath), JSON.stringify(data), 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

function clearChat(projectPath) {
    try {
        const file = fileFor(projectPath);
        if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch (_) {}
}

module.exports = { loadChat, saveChat, clearChat, stripAttachment };
