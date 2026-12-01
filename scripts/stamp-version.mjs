// Stämplar webbappen med ett unikt byggnummer.
// Körs av Netlify (build command) och av GitHub Actions innan Android-appen byggs.
// Båda använder commit-tiden, så webben och APK:n får samma byggnummer för samma commit.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

function git(cmd) {
  try { return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
  catch { return ''; }
}

const build = Number(git('log -1 --format=%ct')) || Math.floor(Date.now() / 1000);
const sha = (process.env.COMMIT_REF || process.env.GITHUB_SHA || git('rev-parse HEAD') || 'lokal').slice(0, 7);

const info = {
  version: pkg.version,          // manuellt versionsnummer (package.json)
  build,                         // unikt byggnummer = commit-tid i sekunder
  sha,
  builtAt: new Date(build * 1000).toISOString(),
};

writeFileSync(new URL('www/version.json', root), JSON.stringify(info, null, 2) + '\n');
writeFileSync(new URL('www/build.js', root), `self.BUILD = ${JSON.stringify(info)};\n`);

// Ändra en rad i sw.js så att webbläsaren ser en ny service worker.
const swUrl = new URL('www/sw.js', root);
const sw = readFileSync(swUrl, 'utf8').replace(/^const BUILD_ID = .*$/m, `const BUILD_ID = '${info.version}-${build}';`);
writeFileSync(swUrl, sw);

console.log(`Stämplade bygge ${info.version} #${build} (${sha})`);
