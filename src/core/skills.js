/**
 * OpenAE Copilot — Local Skills Manager
 * Allows users & AI to save, edit, and reuse After Effects workflow recipes as Markdown files.
 */

const fs = require('fs');
const path = require('path');
const { CONFIG_DIR } = require('./settings');

const SKILLS_DIR = path.join(CONFIG_DIR, 'skills');

const STARTER_SKILLS = {
    'expression-best-practices': {
        title: 'After Effects Expression Best Practices',
        description: 'Safe, clean AE JavaScript expression patterns for overshoot, bounce, wiggle, and responsive layouts.',
        content: [
            '# AE Expression Best Practices',
            '- Always guard against zero division or missing layers with try/catch.',
            '- Use `posterizeTime(fps)` when creating stop-motion looks.',
            '- Smooth inertial bounce:',
            '```js',
            'amp = 0.05; freq = 2.0; decay = 4.0;',
            'n = 0; if (numKeys > 0) { n = nearestKey(time).index; if (key(n).time > time) n--; }',
            'if (n == 0) t = 0; else t = time - key(n).time;',
            'if (n > 0 && t < 1) { v = velocityAtTime(key(n).time - thisComp.frameDuration/10); value + v*amp*Math.sin(freq*t*2*Math.PI)/Math.exp(decay*t); } else value;',
            '```'
        ].join('\n')
    },
    'kinetic-captions': {
        title: 'Kinetic Word-by-Word Captions Workflow',
        description: 'How to transcribe audio and apply animated caption presets cleanly in After Effects.',
        content: [
            '# Kinetic Captions Workflow',
            '1. If an audio or video layer is in the comp, call `transcribe_audio` to get word timestamps.',
            '2. Group words into readable 2-5 word chunks.',
            '3. Call `presets` with `action: "apply"` and pick from `caption.clean`, `caption.karaoke`, `caption.pop`, `caption.neon`, `caption.rise`, or `caption.typewriter`.',
            '4. Call `preview_frames` to visually verify alignment and safe margins.'
        ].join('\n')
    },
    'control-rig-setup': {
        title: 'Control Rig & Expression Linking',
        description: 'Build clean Null control rigs so animators can tweak colors, speeds, and scales from one layer.',
        content: [
            '# Control Rig Workflow',
            '1. Call `create_rig` with flat primary controls (Slider, Color, Checkbox, Point, Angle).',
            '2. Link child layer properties using `thisComp.layer("Control Rig").effect("Control Name")(1)`.',
            '3. Always verify linked expressions via `get_expressions` to confirm zero expression errors.'
        ].join('\n')
    }
};

function sanitizeId(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'untitled-skill';
}

function ensureSkillsDir() {
    if (!fs.existsSync(SKILLS_DIR)) {
        fs.mkdirSync(SKILLS_DIR, { recursive: true });
        for (const [id, skill] of Object.entries(STARTER_SKILLS)) {
            writeSkillFile(id, skill);
        }
    }
}

function writeSkillFile(id, { title, description, content }) {
    const safeId = sanitizeId(id);
    const filePath = path.join(SKILLS_DIR, `${safeId}.json`);
    const data = {
        id: safeId,
        title: title || safeId,
        description: description || '',
        content: content || '',
        updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return data;
}

function listSkills() {
    ensureSkillsDir();
    const files = fs.readdirSync(SKILLS_DIR).filter(f => f.endsWith('.json'));
    return files.map(f => {
        try {
            const d = JSON.parse(fs.readFileSync(path.join(SKILLS_DIR, f), 'utf8'));
            return { id: d.id, title: d.title, description: d.description };
        } catch (_) {
            return null;
        }
    }).filter(Boolean);
}

function getSkill(id) {
    ensureSkillsDir();
    const safeId = sanitizeId(id);
    const filePath = path.join(SKILLS_DIR, `${safeId}.json`);
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function createSkill({ id, title, description, content }) {
    ensureSkillsDir();
    const safeId = sanitizeId(id || title);
    return writeSkillFile(safeId, { title, description, content });
}

function editSkill({ id, title, description, content }) {
    ensureSkillsDir();
    const existing = getSkill(id);
    if (!existing) throw new Error(`Skill not found: ${id}`);
    return writeSkillFile(existing.id, {
        title: title !== undefined ? title : existing.title,
        description: description !== undefined ? description : existing.description,
        content: content !== undefined ? content : existing.content
    });
}

module.exports = {
    SKILLS_DIR,
    listSkills,
    getSkill,
    createSkill,
    editSkill
};
