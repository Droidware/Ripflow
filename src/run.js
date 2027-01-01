// Runs a program and resolves to what it says. With errors, that's what it writes to its error output.
const { spawn } = require('node:child_process');

function run(command, args, input = null, { binary = false, errors: wantsErrors = false, env = process.env } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
        let errors = '';
        const output = [];
        child.stdout.on('data', (data) => output.push(data));
        child.stderr.on('data', (data) => { errors = (errors + data).slice(-4000); });
        child.stdin.on('error', () => {});
        child.on('error', reject);
        child.on('close', (code) => {
            const result = Buffer.concat(output);
            if (code === 0 && wantsErrors) resolve(errors);
            else if (code === 0) resolve(binary ? result : result.toString());
            else reject(new Error(errors.trim().split('\n').at(-1) || `${command} failed`));
        });
        child.stdin.end(input);
    });
}

module.exports = { run };
