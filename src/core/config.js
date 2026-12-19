const fs = require('fs');
const os = require('os');
const path = require('path');
const paths = require('./paths');

const totalMb = Math.floor(os.totalmem() / 1024 / 1024);

const DEFAULTS = {
  ram: Math.min(8192, Math.max(2048, Math.floor(totalMb / 4 / 512) * 512)),
  javaPath: '',
  jvmArgs: '-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M',
  width: 1280,
  height: 720,
  fullscreen: false,
  afterLaunch: 'minimize', // minimize | keep | close
  curseforgeKey: '',
  accent: 'forest',
  scene: 'forest',
  graphics: 'auto', // auto | high | low | flat: how the campsite behind the UI is drawn
  effects: true, // moving snow, leaves, petals and fireflies
  music: true,
  musicVolume: 10, // percent; deliberately quiet
  session: null, // { pid, started } while a game is running
  stats: { totalSeconds: 0, sessions: 0, firstPlayed: null, lastPlayed: null },
};

const file = () => path.join(paths.root(), 'config.json');
let cache = null;

function get() {
  if (cache) return cache;
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf8'));
    cache = { ...DEFAULTS, ...saved, stats: { ...DEFAULTS.stats, ...(saved.stats || {}) } };
  } catch {
    cache = structuredClone(DEFAULTS);
  }
  return cache;
}

function set(patch) {
  cache = { ...get(), ...patch };
  fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  return cache;
}

module.exports = { get, set, totalMb };
