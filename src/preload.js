const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = async (ch, ...args) => {
  const r = await ipcRenderer.invoke(ch, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('nova', {
  call,
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
  },
  pathForFile: file => webUtils.getPathForFile(file),
  on: (ch, fn) => {
    const allowed = ['progress', 'log', 'game:state', 'win:max', 'pack:offline', 'update:state', 'chat'];
    if (!allowed.includes(ch)) return;
    ipcRenderer.on(ch, (_e, data) => fn(data));
  },
});
