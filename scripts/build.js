// Builds build/Ripflow.exe, or build/Ripflow.app and a .zip of it on a Mac, for the chip of that Mac.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { version } = require('../package.json');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const TEMP = path.join(BUILD, '.temp');
const temp = (name) => path.join(TEMP, name);
const MAC = process.platform === 'darwin';
const OUT = path.join(BUILD, MAC ? `Ripflow-mac${process.arch === 'x64' ? '-intel' : ''}.zip` : 'Ripflow.exe');
const run = (command, ...args) => execFileSync(command, args, { stdio: 'pipe' });

let packed; // The folder with the app

function check(exe) {
    const output = execFileSync(exe, ['--check'], { encoding: 'utf8', timeout: 60_000 });
    if (output.trim() !== `ripflow ${version} ok`) throw new Error(`Unexpected answer: ${output}`);
}

const packStep = ['Pack the app', async () => {
    const { packager } = await import('@electron/packager');
    // Only what the app needs. Everything it uses comes with Electron.
    const kept = /^\/(package\.json|LICENSE|src|ui)(\/|$)/;
    [packed] = await packager({
        dir: ROOT,
        out: TEMP,
        name: 'Ripflow',
        platform: process.platform,
        arch: MAC ? process.arch : 'x64',
        asar: true,
        quiet: true,
        prune: false,
        ignore: (file) => file !== '' && !kept.test(file.replace(/\\/g, '/')),
        appBundleId: 'io.github.droidware.ripflow',
        appCategoryType: 'public.app-category.music',
        appCopyright: `Copyright 2022-${new Date().getFullYear()} Androidy`,
        icon: MAC ? temp('Ripflow.icns') : path.join(ROOT, 'ui/icon.ico'),
        win32metadata: { CompanyName: 'Androidy', FileDescription: 'Ripflow', ProductName: 'Ripflow' },
    });
}];

const windowsSteps = [
    packStep,
    ['Make it one file', () => {
        // Translations of Chromium's own texts, which never show up.
        const locales = path.join(packed, 'locales');
        for (const name of fs.readdirSync(locales)) if (name !== 'en-US.pak') fs.rmSync(path.join(locales, name));

        const system = process.env.SystemRoot;
        run(path.join(system, 'System32/tar.exe'), '-a', '-cf', temp('app.zip'), '-C', packed, ...fs.readdirSync(packed));
        const launcher = fs.readFileSync(path.join(__dirname, 'launcher.cs'), 'utf8').replaceAll('@VERSION@', version);
        fs.writeFileSync(temp('launcher.cs'), launcher);
        // Every Windows has this compiler.
        run(
            path.join(system, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
            '/nologo', '/target:winexe', '/platform:x64', '/optimize',
            `/out:${temp('Ripflow.exe')}`, `/win32icon:${path.join(ROOT, 'ui/icon.ico')}`, `/resource:${temp('app.zip')},app.zip`,
            '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll',
            temp('launcher.cs'),
        );
    }],
    ['Check that it runs', () => {
        check(temp('Ripflow.exe'));
        check(path.join(packed, 'Ripflow.exe'));
    }],
    ['Save it', () => {
        // Only replaces the old .exe now, so a failed build never breaks a working one.
        try {
            fs.renameSync(temp('Ripflow.exe'), OUT);
        } catch (error) {
            if (!['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
            throw new Error('Ripflow.exe is in use. Close Ripflow and build again.');
        }
    }],
];

const macSteps = [
    ['Make the icon', () => {
        const icons = temp('Ripflow.iconset');
        fs.mkdirSync(icons);
        for (const size of [16, 32, 128, 256, 512]) {
            for (const scale of [1, 2]) {
                const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
                run('sips', '-z', String(size * scale), String(size * scale), path.join(ROOT, 'ui/icon-mac.png'), '--out', path.join(icons, name));
            }
        }
        run('iconutil', '-c', 'icns', icons, '-o', temp('Ripflow.icns'));
    }],
    packStep,
    // Macs with Apple chips only run signed programs. This signature doesn't say who made it.
    ['Sign it', () => run('codesign', '--force', '--deep', '--sign', '-', path.join(packed, 'Ripflow.app'))],
    ['Check that it runs', () => {
        run('codesign', '--verify', '--deep', '--strict', path.join(packed, 'Ripflow.app'));
        check(path.join(packed, 'Ripflow.app/Contents/MacOS/Ripflow'));
    }],
    ['Save it', () => {
        const app = path.join(BUILD, 'Ripflow.app');
        fs.rmSync(app, { recursive: true, force: true });
        fs.renameSync(path.join(packed, 'Ripflow.app'), app);
        fs.rmSync(OUT, { force: true });
        run('ditto', '-c', '-k', '--keepParent', app, OUT);
    }],
];

async function main() {
    if (!MAC && process.platform !== 'win32') throw new Error('The app can only be built on Windows or a Mac');
    const steps = MAC ? macSteps : windowsSteps;
    const started = performance.now();
    const seconds = (since) => `${((performance.now() - since) / 1000).toFixed(1)}s`;
    console.log(`\n  Building Ripflow ${version}\n`);

    fs.rmSync(TEMP, { recursive: true, force: true });
    fs.mkdirSync(TEMP, { recursive: true });
    try {
        for (const [i, [name, step]] of steps.entries()) {
            const since = performance.now();
            process.stdout.write(`  ${i + 1}/${steps.length}  ${name.padEnd(22)}`);
            try {
                await step();
            } catch (error) {
                console.log('failed');
                throw error;
            }
            console.log(seconds(since));
        }
    } finally {
        fs.rmSync(TEMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    const size = (fs.statSync(OUT).size / 1e6).toFixed(0);
    console.log(`\n  Done in ${seconds(started)}: ${path.relative(process.cwd(), OUT)} (${size} MB)\n`);
}

main().catch((error) => {
    console.error(`\n  Build failed: ${[error.message, error.stdout, error.stderr].map((text) => text?.toString().trim()).filter(Boolean).join('\n')}\n`);
    process.exitCode = 1;
});
