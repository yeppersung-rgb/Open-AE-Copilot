/**
 * OpenAE Copilot — Universal Reference File & Attachment Processor
 * Supports ALL file types added via File Picker, Drag & Drop, or Clipboard Paste:
 *   - Images (.png, .jpg, .jpeg, .webp, .gif, .bmp, .svg)
 *   - Documents (.pdf)
 *   - Text / Code / Subtitles / Data (.txt, .md, .json, .jsx, .js, .ts, .srt, .vtt, .ass, .csv, .xml, .yaml, .html, .css, .py, ...)
 *   - AE & Design Assets (.aep, .ffx, .mogrt, .psd, .ai, .eps, .mp4, .mov, .mp3, .wav, .m4a, .ttf, .otf, .zip, ...)
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const STAGING_DIR = path.join(os.tmpdir(), 'openae-attachments');
const MAX_INLINE_TEXT_BYTES = 64 * 1024; // 64 KB inline text preview
const MAX_INLINE_VISION_BYTES = 12 * 1024 * 1024; // 12 MB max base64 payload

const MIME_BY_EXT = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.avi': 'video/x-msvideo',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.flac': 'audio/flac',
    '.ogg': 'audio/ogg',
    '.json': 'application/json',
    '.jsx': 'text/javascript',
    '.js': 'text/javascript',
    '.ts': 'text/typescript',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.srt': 'text/plain',
    '.vtt': 'text/vtt',
    '.ass': 'text/plain',
    '.csv': 'text/csv',
    '.tsv': 'text/tab-separated-values',
    '.xml': 'application/xml',
    '.html': 'text/html',
    '.css': 'text/css',
    '.yaml': 'text/yaml',
    '.yml': 'text/yaml',
    '.py': 'text/x-python',
    '.ps1': 'text/plain',
    '.sh': 'text/x-shellscript',
    '.aep': 'application/x-aftereffects-project',
    '.ffx': 'application/x-aftereffects-preset',
    '.mogrt': 'application/x-motion-graphics-template',
    '.psd': 'image/vnd.adobe.photoshop',
    '.ai': 'application/postscript'
};

const TEXT_EXTENSIONS = new Set([
    '.txt', '.md', '.json', '.jsx', '.js', '.mjs', '.cjs', '.ts', '.tsx',
    '.srt', '.vtt', '.ass', '.ssa', '.lrc', '.csv', '.tsv', '.xml', '.svg',
    '.html', '.htm', '.css', '.scss', '.yaml', '.yml', '.toml', '.ini',
    '.conf', '.log', '.py', '.sh', '.bat', '.cmd', '.ps1', '.sql', '.glsl', '.frag', '.vert'
]);

const VISION_IMAGE_MIMES = new Set([
    'image/png', 'image/jpeg', 'image/webp', 'image/gif'
]);

function ensureStagingDir() {
    if (!fs.existsSync(STAGING_DIR)) {
        fs.mkdirSync(STAGING_DIR, { recursive: true });
    }
    return STAGING_DIR;
}

function sanitizeFilename(name) {
    return String(name || 'attachment')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .slice(0, 120) || 'attachment';
}

function guessMimeType(filename, fallbackMime = '') {
    if (fallbackMime && fallbackMime !== 'application/octet-stream') return fallbackMime;
    const ext = path.extname(String(filename || '')).toLowerCase();
    return MIME_BY_EXT[ext] || fallbackMime || 'application/octet-stream';
}

function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function isLikelyTextBuffer(buf) {
    if (!buf || buf.length === 0) return true;
    const sampleLen = Math.min(buf.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
        const byte = buf[i];
        // Null byte strongly indicates binary file
        if (byte === 0) return false;
    }
    return true;
}

function getFileBadge(filename, mimeType) {
    const ext = path.extname(String(filename || '')).toLowerCase();
    if (VISION_IMAGE_MIMES.has(mimeType) || ext === '.svg' || ext === '.bmp') return '🖼';
    if (mimeType.startsWith('video/') || ['.mp4', '.mov', '.mkv', '.avi', '.webm'].includes(ext)) return '🎬';
    if (mimeType.startsWith('audio/') || ['.mp3', '.wav', '.m4a', '.aac', '.flac'].includes(ext)) return '🎵';
    if (ext === '.aep' || ext === '.ffx' || ext === '.mogrt') return '✨';
    if (ext === '.psd' || ext === '.ai') return '🎨';
    if (ext === '.srt' || ext === '.vtt' || ext === '.ass') return '💬';
    if (ext === '.jsx' || ext === '.js' || ext === '.json') return '📜';
    if (ext === '.pdf') return '📕';
    return '📄';
}

/**
 * Normalizes a DOM File / Blob or local file path into a structured attachment record.
 * Guarantees a real local `filePath` on disk (staging clipboard/in-memory blobs automatically).
 */
async function createAttachmentFromInput(input) {
    ensureStagingDir();

    // Case 1: Plain local path string
    if (typeof input === 'string') {
        const absPath = path.resolve(input);
        if (!fs.existsSync(absPath)) throw new Error(`文件不存在: ${absPath}`);
        const stat = fs.statSync(absPath);
        if (stat.isDirectory()) throw new Error(`暂不支持直接添加整个文件夹，请选择具体文件: ${path.basename(absPath)}`);
        const name = path.basename(absPath);
        const mimeType = guessMimeType(name);
        return await enrichAttachment({ name, filePath: absPath, size: stat.size, mimeType });
    }

    // Case 2: Browser/CEP File or Blob object (from <input type="file">, Drag & Drop, or Clipboard Paste)
    const rawName = input.name || `clipboard_${Date.now()}.${(input.type || 'image/png').split('/')[1] || 'bin'}`;
    const name = sanitizeFilename(rawName);
    const nativePath = input.path && typeof input.path === 'string' && fs.existsSync(input.path) ? input.path : '';

    if (nativePath) {
        const stat = fs.statSync(nativePath);
        if (stat.isDirectory()) throw new Error(`暂不支持直接添加文件夹，请拖入文件: ${name}`);
        const mimeType = guessMimeType(name, input.type);
        return await enrichAttachment({ name, filePath: nativePath, size: stat.size, mimeType });
    }

    // In-memory File/Blob (e.g. pasted screenshot via Ctrl+V) -> write to staging dir
    const arrayBuf = await input.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    const uniqueName = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${name}`;
    const stagedPath = path.join(STAGING_DIR, uniqueName);
    fs.writeFileSync(stagedPath, buf);
    const mimeType = guessMimeType(name, input.type);
    return await enrichAttachment({ name, filePath: stagedPath, size: buf.length, mimeType });
}

async function enrichAttachment({ name, filePath, size, mimeType }) {
    const ext = path.extname(name).toLowerCase();
    const isVisionImage = VISION_IMAGE_MIMES.has(mimeType);
    const isPdf = mimeType === 'application/pdf' || ext === '.pdf';
    const isVideo = mimeType.startsWith('video/') || ['.mp4', '.mov', '.mkv', '.avi', '.webm'].includes(ext);

    let previewDataUrl = null;
    let base64 = null;
    let storyboardPath = null;
    let textContent = null;
    let textTruncated = false;

    try {
        if (isVisionImage && size <= MAX_INLINE_VISION_BYTES) {
            base64 = fs.readFileSync(filePath).toString('base64');
            previewDataUrl = `data:${mimeType};base64,${base64}`;
        } else if (isPdf && size <= MAX_INLINE_VISION_BYTES) {
            base64 = fs.readFileSync(filePath).toString('base64');
        } else if (isVideo && typeof document !== 'undefined') {
            // Pre-extract a 6-frame Contact Sheet JPEG in <0.5s so AI immediately sees video content!
            const { extractVideoFramesViaDom } = require('./tools');
            const sheet = await extractVideoFramesViaDom(filePath, null, 6, 1080);
            if (sheet && sheet.ok && sheet._image) {
                storyboardPath = sheet.contactSheetPath;
                base64 = sheet._image.base64;
                previewDataUrl = `data:${sheet._image.mimeType};base64,${base64}`;
            }
        }

        // Read text content for code/subtitles/JSON/SVG/text or small UTF-8 files
        if (!isVisionImage && !isPdf && !isVideo && size > 0) {
            const readLen = Math.min(size, MAX_INLINE_TEXT_BYTES);
            const fd = fs.openSync(filePath, 'r');
            const sliceBuf = Buffer.alloc(readLen);
            fs.readSync(fd, sliceBuf, 0, readLen, 0);
            fs.closeSync(fd);

            if (TEXT_EXTENSIONS.has(ext) || (size <= MAX_INLINE_TEXT_BYTES && isLikelyTextBuffer(sliceBuf))) {
                textContent = sliceBuf.toString('utf8');
                textTruncated = size > MAX_INLINE_TEXT_BYTES;
            }
        }
    } catch (_) {}

    return {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        ext,
        filePath,
        size,
        sizeLabel: formatBytes(size),
        mimeType,
        badge: getFileBadge(name, mimeType),
        isVisionImage: isVisionImage || Boolean(storyboardPath),
        visionMimeType: storyboardPath ? 'image/jpeg' : mimeType,
        isPdf,
        isVideo,
        storyboardPath,
        previewDataUrl,
        base64,
        textContent,
        textTruncated
    };
}

/**
 * Formats text context describing all attached reference files for the LLM/CLI prompt,
 * including inline text contents for text/code/subtitle files and AE tool hints for media/presets.
 */
function buildAttachmentsTextContext(attachments = []) {
    if (!Array.isArray(attachments) || attachments.length === 0) return '';
    const blocks = ['\n\n[User Attached Reference Files]:'];

    for (const att of attachments) {
        const hints = [];
        if (att.ext === '.ffx') {
            hints.push('AE Preset file: can be applied to a layer via ExtendScript `layer.applyPreset(new File(path))`');
        } else if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.psd', '.ai', '.mp4', '.mov', '.mp3', '.wav', '.m4a', '.aep'].includes(att.ext)) {
            hints.push('Importable AE asset: call `import_local_file` with `filePath` to import into the AE project/comp');
        }
        if (att.isVideo) {
            if (att.storyboardPath) {
                hints.push(`IMPORTANT: Do NOT attempt to read the raw binary video file directly! A 6-frame visual Contact Sheet JPEG of this video has ALREADY been extracted at storyboardPath="${att.storyboardPath}" — read/view that JPEG image immediately to inspect the video's visual frames! You can also call preview_frames({ sourcePath: "${att.filePath}", times: [...] }) to inspect specific timestamps`);
            } else {
                hints.push(`IMPORTANT: Do NOT read raw binary video bytes! Call preview_frames({ sourcePath: "${att.filePath}" }) to render a 6-frame Contact Sheet JPEG and view it`);
            }
        }
        if (att.mimeType.startsWith('audio/') || att.isVideo) {
            hints.push('Call `transcribe_audio` with `filePath` if speech transcription is needed');
        }

        const headerAttrs = [
            `name="${att.name}"`,
            `path="${att.filePath}"`,
            `type="${att.mimeType}"`,
            `size="${att.sizeLabel}"`
        ];
        if (att.storyboardPath) headerAttrs.push(`storyboardImagePath="${att.storyboardPath}"`);
        if (hints.length > 0) headerAttrs.push(`hint="${hints.join('; ')}"`);

        if (att.textContent !== null) {
            const truncNote = att.textTruncated ? '\n... [truncated to first 64 KB; read full file from path if needed]' : '';
            blocks.push(`<reference_file ${headerAttrs.join(' ')}>\n${att.textContent}${truncNote}\n</reference_file>`);
        } else {
            blocks.push(`<reference_file ${headerAttrs.join(' ')} />`);
        }
    }

    return blocks.join('\n');
}

/**
 * Re-hydrate a persisted (stripped) attachment: re-read thumbnails/base64/text/storyboard from disk.
 */
async function rehydrateAttachment(saved) {
    try {
        if (!saved || !saved.filePath || !fs.existsSync(saved.filePath)) {
            return { ...saved, missing: true };
        }
        return await enrichAttachment({
            name: saved.name,
            filePath: saved.filePath,
            size: saved.size,
            mimeType: saved.mimeType
        });
    } catch (_) {
        return saved;
    }
}

module.exports = {
    STAGING_DIR,
    createAttachmentFromInput,
    rehydrateAttachment,
    buildAttachmentsTextContext,
    formatBytes,
    getFileBadge
};
