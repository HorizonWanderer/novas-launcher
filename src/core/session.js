// Lets Minecraft outlive the launcher. The game is detached and writes its output to files
// (a pipe would break when the launcher closes), and config.session remembers the process so
// a reopened launcher can pick it back up.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { StringDecoder } = require('string_decoder');
const paths = require('./paths');

const outFile = () => path.join(paths.root(), 'game-out.log');
const errFile = () => path.join(paths.root(), 'game-err.log');

/** Fresh output files for a new launch. Close them once the child has its own handles. */
function openOutput() {
  const out = fs.openSync(outFile(), 'w');
  const err = fs.openSync(errFile(), 'w');
  return { stdio: ['ignore', out, err], close: () => { fs.closeSync(out); fs.closeSync(err); } };
}

// A reopened launcher only replays the end of a long log.
const REPLAY_BYTES = 200 * 1024;

function tail(file, onText, fromEnd) {
  const decoder = new StringDecoder('utf8');
  let pos = 0, skipPartial = false;
  if (fromEnd) {
    try { pos = Math.max(0, fs.statSync(file).size - REPLAY_BYTES); skipPartial = pos > 0; } catch { /* not written yet */ }
  }
  return () => {
    let fd;
    try { fd = fs.openSync(file, 'r'); } catch { return; }
    try {
      const buf = Buffer.alloc(64 * 1024);
      for (let n; (n = fs.readSync(fd, buf, 0, buf.length, pos)) > 0;) {
        pos += n;
        let text = decoder.write(buf.subarray(0, n));
        if (skipPartial) { // drop the half line / half XML event we landed in
          const at = text.search(/<log4j:Event|\n/);
          text = at === -1 ? '' : text.slice(at);
          skipPartial = at === -1;
        }
        if (text) onText(text);
      }
    } finally { fs.closeSync(fd); }
  };
}

/** Stream the game's output; returns a function that reads what's left and stops. */
function follow({ onOut, onErr, fromEnd = false }) {
  const readOut = tail(outFile(), onOut, fromEnd);
  const readErr = tail(errFile(), text => text.split(/\r?\n/).filter(Boolean).forEach(onErr), fromEnd);
  const read = () => { readOut(); readErr(); };
  const timer = setInterval(read, 300);
  return () => { clearInterval(timer); read(); };
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
}

/** Is the saved pid still our game? Windows reuses pids, so also check it is a Java process. */
function isRunning(pid) {
  if (!pid || !alive(pid)) return Promise.resolve(false);
  if (process.platform !== 'win32') {
    return new Promise(resolve => {
      execFile('ps', ['-p', String(pid), '-o', 'comm='], (e, stdout) => resolve(!!e || /java/i.test(stdout)));
    });
  }
  return new Promise(resolve => {
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true },
      (e, stdout) => resolve(!!e || /^"javaw?\.exe"/im.test(stdout)));
  });
}

/** When the game last wrote anything: our best end time if it quit while the launcher was closed. */
function lastActivity() {
  return Math.max(0, ...[outFile(), errFile(), paths.instance('logs', 'latest.log')].map(f => {
    try { return fs.statSync(f).mtimeMs; } catch { return 0; }
  }));
}

module.exports = { openOutput, follow, alive, isRunning, lastActivity };
