// Builds build/Ripflow.exe: one file with Node.js, the app and its UI inside.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { version } = require('../package.json');
const { FILES } = require('../src/assets');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'build', 'Ripflow.exe');
const TEMP = path.join(ROOT, 'build', '.temp');
const temp = (name) => path.join(TEMP, name);

const steps = [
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
    ['Put it in Node.js', async () => {
        // Node's signature has to go, it's not valid anymore once the file is changed.
        const { NtExecutable } = await import('resedit');
        const node = NtExecutable.from(fs.readFileSync(process.execPath), { ignoreCert: true });
        fs.writeFileSync(temp('Ripflow.exe'), Buffer.from(node.generate()));
        await require('postject').inject(temp('Ripflow.exe'), 'NODE_SEA_BLOB', fs.readFileSync(temp('app.blob')), {
            sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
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
    ['Check that it runs', () => {
        const output = execFileSync(temp('Ripflow.exe'), ['--check'], { encoding: 'utf8', timeout: 30_000 });
        if (output.trim() !== `ripflow ${version} ok`) throw new Error(`Unexpected answer: ${output}`);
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

async function main() {
    if (process.platform !== 'win32') throw new Error('The .exe can only be built on Windows');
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
