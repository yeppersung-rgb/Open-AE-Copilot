/**
 * OpenAE Copilot — Clean MIT-Licensed CEP Bridge
 * Talks directly to Adobe CEP's window.__adobe_cep__ (no proprietary SDK files required).
 * Also works gracefully in browser/Node test environments when __adobe_cep__ is absent.
 */

const fs = require('fs');
const path = require('path');

class CEPBridge {
    constructor() {
        this.cep = (typeof window !== 'undefined' && window.__adobe_cep__) ? window.__adobe_cep__ : null;
        this.initialized = false;
        this.extRoot = this._resolveExtensionRoot();
    }

    isInsideAE() {
        return !!this.cep;
    }

    _resolveExtensionRoot() {
        if (this.cep && typeof this.cep.getSystemPath === 'function') {
            try {
                let extPath = this.cep.getSystemPath('extension');
                if (extPath.startsWith('file://')) {
                    extPath = decodeURIComponent(extPath.replace(/^file:\/\/\/?/, ''));
                    if (process.platform === 'win32' && !/^[A-Za-z]:/.test(extPath)) {
                        extPath = extPath.replace(/^\//, '');
                    } else if (process.platform !== 'win32' && !extPath.startsWith('/')) {
                        extPath = '/' + extPath;
                    }
                }
                return extPath;
            } catch (_) {}
        }
        return path.resolve(__dirname, '..', '..');
    }

    evalScript(script) {
        return new Promise((resolve, reject) => {
            if (!this.cep) {
                return reject(new Error('Not running inside Adobe After Effects CEP environment.'));
            }
            this.cep.evalScript(script, (res) => {
                if (res === 'EvalScript error.') {
                    return reject(new Error('ExtendScript evaluation error.'));
                }
                resolve(res);
            });
        });
    }

    async initHost() {
        if (!this.cep || this.initialized) return;
        const json2Path = path.join(this.extRoot, 'jsx', 'json2.jsx');
        const hostPath = path.join(this.extRoot, 'jsx', 'host.jsx');
        const json2Code = fs.readFileSync(json2Path, 'utf8');
        const hostCode = fs.readFileSync(hostPath, 'utf8');
        await this.evalScript(json2Code);
        await this.evalScript(hostCode);
        this.initialized = true;
    }

    async callHost(methodName, options = {}) {
        await this.initHost();
        const payload = JSON.stringify(JSON.stringify(options));
        const res = await this.evalScript(`OpenAE.${methodName}(${payload})`);
        try {
            return JSON.parse(res);
        } catch (err) {
            return { ok: false, error: `Invalid JSON from AE host: ${String(res).slice(0, 300)}` };
        }
    }

    openExtension(extensionId) {
        if (this.cep && typeof this.cep.requestOpenExtension === 'function') {
            this.cep.requestOpenExtension(extensionId, '');
        }
    }

    closeExtension() {
        if (this.cep && typeof this.cep.closeExtension === 'function') {
            this.cep.closeExtension();
        }
    }

    addEventListener(type, listener) {
        if (this.cep && typeof this.cep.addEventListener === 'function') {
            this.cep.addEventListener(type, listener);
        }
    }

    dispatchEvent(type, data) {
        if (this.cep && typeof this.cep.dispatchEvent === 'function') {
            const event = {
                type,
                scope: 'APPLICATION',
                appId: 'AEFT',
                extensionId: 'com.openae.copilot',
                data: typeof data === 'string' ? data : JSON.stringify(data)
            };
            this.cep.dispatchEvent(event);
        }
    }
}

module.exports = new CEPBridge();
