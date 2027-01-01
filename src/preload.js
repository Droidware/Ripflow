// The only connection between the page and the app.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('ripflow', {
    call: (name, body) => ipcRenderer.invoke('call', name, body),
    pathOf: (file) => webUtils.getPathForFile(file),
    listen: (handler) => ipcRenderer.on('event', (_, topic, data) => handler(topic, data)),
});
