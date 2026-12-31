const print = (color, label, message) => console.log(`\x1b[${color}m${label}\x1b[0m ${message}`);

module.exports = {
    info: (message) => print(36, 'ripflow', message),
    warning: (message) => print(33, 'warning', message),
    error: (message) => print(31, 'error', message),
};
