const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function resolveBridgeExePath() {
  const devPath = path.join(__dirname, '..', '..', 'native', 'LiveCaptionsBridge.exe');
  if (fs.existsSync(devPath)) return devPath;
  if (process.resourcesPath) {
    const resPath = path.join(process.resourcesPath, 'native', 'LiveCaptionsBridge.exe');
    if (fs.existsSync(resPath)) return resPath;
  }
  return devPath;
}

class BridgeManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.exePath = options.exePath || resolveBridgeExePath();
    this.proc = null;
    this.buffer = '';
    this.running = false;
    this.stopping = false;
    this.state = 'idle';
    this.message = '未启动监听';
    this.recognitionLang = '';
  }

  isRunning() {
    return this.running && this.proc !== null;
  }

  getStatus() {
    return {
      running: this.isRunning(),
      state: this.state,
      message: this.message,
      recognitionLang: this.recognitionLang
    };
  }

  start({ hideNativeWindow = true, closeNativeOnExit = true, sourceLang = 'en-US' } = {}) {
    if (this.proc) {
      return Promise.resolve(this.getStatus());
    }
    if (!fs.existsSync(this.exePath)) {
      this.state = 'error';
      this.message = `未找到 UIA 桥接程序: ${this.exePath}，请先运行 npm run build:bridge`;
      this.emit('status', { state: this.state, message: this.message, ts: Date.now() });
      return Promise.reject(new Error(this.message));
    }

    this.stopping = false;
    const args = [];
    if (hideNativeWindow) args.push('--hide');
    if (closeNativeOnExit) args.push('--close-on-exit');
    if (sourceLang) {
      args.push('--lang', String(sourceLang));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const proc = spawn(this.exePath, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      this.proc = proc;
      this.running = true;
      this.buffer = '';
      this.state = 'starting';
      this.message = '正在拉起 Windows 11 实时字幕...';

      const finish = (err) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve(this.getStatus());
      };

      const startupTimer = setTimeout(() => {
        finish();
      }, 3500);

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        this.buffer += chunk;
        let idx;
        while ((idx = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, idx).trim();
          this.buffer = this.buffer.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.type === 'status') {
              this.state = msg.state || 'unknown';
              this.message = msg.message || '';
              if (msg.recognitionLang) {
                this.recognitionLang = msg.recognitionLang;
              }
              this.emit('status', msg);
              if (msg.state === 'listening' || msg.state === 'needs_language_pack' || msg.state === 'error') {
                clearTimeout(startupTimer);
                finish();
              }
            } else if (msg.type === 'caption') {
              this.emit('caption', msg);
            }
          } catch {
            // ignore non-JSON debug line
          }
        }
      });

      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', (errText) => {
        const trimmed = String(errText || '').trim();
        if (trimmed) {
          this.emit('status', { state: 'error', message: trimmed, ts: Date.now() });
        }
      });

      proc.on('error', (err) => {
        clearTimeout(startupTimer);
        this.proc = null;
        this.running = false;
        this.state = 'error';
        this.message = err.message;
        this.emit('status', { state: 'error', message: err.message, ts: Date.now() });
        finish(err);
      });

      proc.on('exit', (code, signal) => {
        clearTimeout(startupTimer);
        const wasStopping = this.stopping;
        this.proc = null;
        this.running = false;
        this.stopping = false;
        if (!wasStopping && this.state !== 'error') {
          this.state = 'stopped';
          this.message = '实时字幕监听已停止';
          this.emit('status', { state: 'stopped', message: this.message, ts: Date.now() });
        }
        this.emit('exit', { code, signal });
        finish();
      });
    });
  }

  sendCommand(cmd) {
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) {
      return false;
    }
    try {
      this.proc.stdin.write(JSON.stringify({ cmd }) + '\n', 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  stop() {
    if (!this.proc) {
      this.running = false;
      this.state = 'stopped';
      this.message = '实时字幕监听已停止';
      return Promise.resolve(this.getStatus());
    }

    this.stopping = true;
    const proc = this.proc;
    return new Promise((resolve) => {
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        this.proc = null;
        this.running = false;
        this.stopping = false;
        this.state = 'stopped';
        this.message = '实时字幕监听已停止';
        this.emit('status', { state: 'stopped', message: this.message, ts: Date.now() });
        resolve(this.getStatus());
      };

      const killTimer = setTimeout(() => {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        cleanup();
      }, 2000);

      proc.once('exit', () => {
        clearTimeout(killTimer);
        cleanup();
      });

      this.sendCommand('stop');
      try {
        proc.stdin.end();
      } catch {
        // ignore
      }
    });
  }
}

module.exports = {
  BridgeManager,
  resolveBridgeExePath
};
