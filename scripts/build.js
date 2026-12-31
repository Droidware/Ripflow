// Builds build/Ripflow.exe, or build/Ripflow.app and a .zip of it on a Mac.
// Either has Node.js, the app and its UI in one program.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { version } = require('../package.json');
const { FILES } = require('../src/assets');

const ROOT = path.join(__dirname, '..');
const MAC = process.platform === 'darwin';
const OUT = path.join(ROOT, 'build', MAC ? 'Ripflow-mac.zip' : 'Ripflow.exe');
const TEMP = path.join(ROOT, 'build', '.temp');
const temp = (name) => path.join(TEMP, name);
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const run = (command, ...args) => execFileSync(command, args, { stdio: 'pipe' });

function check(exe) {
    const output = execFileSync(exe, ['--check'], { encoding: 'utf8', timeout: 30_000 });
    if (output.trim() !== `ripflow ${version} ok`) throw new Error(`Unexpected answer: ${output}`);
}

const bundleSteps = [
    ['Bundle the code', async () => {
        await require('esbuild').build({
            entryPoints: [path.join(ROOT, 'src/main.js')],
            outfile: temp('app.js'),
            bundle: true,
            minify: true,
            platform: 'node',
            target: `node${process.versions.node}`,
            logLevel: 'error',
        });
    }],
    ['Pack the UI', () => {
        fs.writeFileSync(temp('sea.json'), JSON.stringify({
            main: temp('app.js'),
            output: temp('app.blob'),
            disableExperimentalSEAWarning: true,
            assets: Object.fromEntries(FILES.map((name) => [name, path.join(ROOT, 'ui', name)])),
        }));
        execFileSync(process.execPath, ['--experimental-sea-config', temp('sea.json')], { stdio: 'pipe' });
    }],
];

const windowsSteps = [
    ['Put it in Node.js', async () => {
        // Node's signature has to go, it's not valid anymore once the file is changed.
        const { NtExecutable } = await import('resedit');
        const node = NtExecutable.from(fs.readFileSync(process.execPath), { ignoreCert: true });
        fs.writeFileSync(temp('Ripflow.exe'), Buffer.from(node.generate()));
        await require('postject').inject(temp('Ripflow.exe'), 'NODE_SEA_BLOB', fs.readFileSync(temp('app.blob')), {
            sentinelFuse: FUSE,
        });
    }],
    ['Add icon and details', async () => {
        const { NtExecutable, NtExecutableResource, Data, Resource } = await import('resedit');
        const exe = NtExecutable.from(fs.readFileSync(temp('Ripflow.exe')));
        exe.newHeader.optionalHeader.subsystem = 2; // A windowed app, so no console opens

        const resources = NtExecutableResource.from(exe);
        const icon = Data.IconFile.from(fs.readFileSync(path.join(ROOT, 'ui/icon.ico')));
        const [group] = Resource.IconGroupEntry.fromEntries(resources.entries);
        Resource.IconGroupEntry.replaceIconsForResource(
            resources.entries, group?.id ?? 1, group?.lang ?? 1033, icon.icons.map((item) => item.data),
        );

        const [info] = Resource.VersionInfo.fromEntries(resources.entries);
        const [language] = info.getAllLanguagesForStringValues();
        info.removeAllStringValues(language);
        info.setFileVersion(version, language.lang);
        info.setProductVersion(version, language.lang);
        info.setStringValues(language, {
            ProductName: 'Ripflow',
            FileDescription: 'Ripflow',
            CompanyName: 'Androidy',
            LegalCopyright: `Copyright 2022-${new Date().getFullYear()} Androidy`,
            OriginalFilename: 'Ripflow.exe',
        });
        info.outputToResourceEntries(resources.entries);
        resources.outputResource(exe);
        fs.writeFileSync(temp('Ripflow.exe'), Buffer.from(exe.generate()));
    }],
    ['Check that it runs', () => check(temp('Ripflow.exe'))],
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

const APP = temp('Ripflow.app');
const MAC_EXE = path.join(APP, 'Contents/MacOS/Ripflow');
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>Ripflow</string>
    <key>CFBundleExecutable</key><string>Ripflow</string>
    <key>CFBundleIdentifier</key><string>io.github.droidware.ripflow</string>
    <key>CFBundleIconFile</key><string>Ripflow</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>${version}</string>
    <key>CFBundleVersion</key><string>${version}</string>
    <key>LSMinimumSystemVersion</key><string>13.5</string>
    <key>LSUIElement</key><true/>
</dict>
</plist>
`;

const macSteps = [
    ['Put it in Node.js', async () => {
        fs.mkdirSync(path.dirname(MAC_EXE), { recursive: true });
        fs.copyFileSync(process.execPath, MAC_EXE);
        fs.chmodSync(MAC_EXE, 0o755);
        // Node's signature has to go, it's not valid anymore once the file is changed.
        run('codesign', '--remove-signature', MAC_EXE);
        await require('postject').inject(MAC_EXE, 'NODE_SEA_BLOB', fs.readFileSync(temp('app.blob')), {
            sentinelFuse: FUSE, machoSegmentName: 'NODE_SEA',
        });
    }],
    ['Add icon and details', () => {
        const icons = temp('Ripflow.iconset');
        fs.mkdirSync(icons);
        for (const size of [16, 32, 128, 256, 512]) {
            for (const scale of [1, 2]) {
                const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
                run('sips', '-z', String(size * scale), String(size * scale), path.join(ROOT, 'ui/icon-mac.png'), '--out', path.join(icons, name));
            }
        }
        const resources = path.join(APP, 'Contents/Resources');
        fs.mkdirSync(resources);
        run('iconutil', '-c', 'icns', icons, '-o', path.join(resources, 'Ripflow.icns'));
        fs.writeFileSync(path.join(APP, 'Contents/Info.plist'), PLIST);
    }],
    // Macs with Apple chips only run signed programs. This signature doesn't say who made it.
    ['Sign it', () => run('codesign', '--force', '--sign', '-', APP)],
    ['Check that it runs', () => {
        run('codesign', '--verify', '--strict', APP);
        check(MAC_EXE);
    }],
    ['Save it', () => {
        const app = path.join(ROOT, 'build/Ripflow.app');
        fs.rmSync(app, { recursive: true, force: true });
        fs.renameSync(APP, app);
        fs.rmSync(OUT, { force: true });
        run('ditto', '-c', '-k', '--keepParent', app, OUT);
    }],
];

async function main() {
    if (!MAC && process.platform !== 'win32') throw new Error('The app can only be built on Windows or a Mac');
    const steps = [...bundleSteps, ...(MAC ? macSteps : windowsSteps)];
    const started = performance.now();
    const seconds = (since) => `${((performance.now() - since) / 1000).toFixed(1)}s`;
    console.log(`\n  Building Ripflow ${version} with Node.js ${process.versions.node}\n`);

    fs.rmSync(TEMP, { recursive: true, force: true });
    fs.mkdirSync(TEMP, { recursive: true });
    try {
        for (const [i, [name, run]] of steps.entries()) {
            const since = performance.now();
            process.stdout.write(`  ${i + 1}/${steps.length}  ${name.padEnd(22)}`);
            try {
                await run();
            } catch (error) {
                console.log('failed');
                throw error;
            }
            console.log(seconds(since));
        }
    } finally {
        fs.rmSync(TEMP, { recursive: true, force: true });
    }
    const size = (fs.statSync(OUT).size / 1e6).toFixed(0);
    console.log(`\n  Done in ${seconds(started)}: ${path.relative(process.cwd(), OUT)} (${size} MB)\n`);
}

main().catch((error) => {
    console.error(`\n  Build failed: ${error.stderr?.toString().trim() || error.message}\n`);
    process.exitCode = 1;
});
