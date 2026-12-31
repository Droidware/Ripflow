// The only connection between the page and the app.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ripflow', {
    call: (name, body) => ipcRenderer.invoke('call', name, body),
    listen: (handler) => ipcRenderer.on('event', (_, topic, data) => handler(topic, data)),
});
