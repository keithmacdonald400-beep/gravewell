// Print the release notes for one version: the CHANGELOG.md section plus the standard file list.
// Usage: node scripts/release-notes.mjs [version]   (default: the version in package.json)

import { readFileSync } from 'node:fs';

function fail(message) {
  console.error('release-notes: ' + message);
  process.exit(1);
}

let pkg;
try {
  pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
} catch (e) {
  fail('cannot read package.json: ' + e.message);
}

const version = process.argv[2] || pkg.version;
if (!version) fail('no version given and package.json has no version');

let raw;
try {
  raw = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
} catch (e) {
  fail('cannot read CHANGELOG.md: ' + e.message);
}

const lines = raw.replace(/\r\n/g, '\n').split('\n').map(line => line.trimEnd());
const heading = '## ' + version;

// Match '## 1.1.0' or '## 1.1.0 - ...', but not '## 1.1.00'.
const start = lines.findIndex(line => line === heading || line.startsWith(heading + ' ') || line.startsWith(heading + '\t'));
if (start === -1) fail(`no '${heading}' section in CHANGELOG.md`);

let end = lines.length;
for (let i = start + 1; i < lines.length; i++) {
  if (lines[i].startsWith('## ')) { end = i; break; }
}

const body = lines.slice(start + 1, end).join('\n').trim();
if (!body) fail(`the '${heading}' section in CHANGELOG.md is empty`);

const footer = [
  'Files:',
  `- Gravewell-Setup-${version}.exe: the installer. It adds a desktop shortcut, a Start menu shortcut and an uninstaller, and lists Gravewell in Windows Settings > Apps. To uninstall, open Settings > Apps > Installed apps > Gravewell > Uninstall, or run "Uninstall Gravewell.exe" in the game folder.`,
  `- Gravewell-${version}-win-x64.zip: the same game as plain files. Unzip it and run Gravewell.exe.`,
  '',
  'The installed game checks for new versions by itself (Windows installer only).',
  '',
  'This build may not be code-signed. If Windows SmartScreen says "Windows protected your PC", click More info, then Run anyway.',
  '',
  'Press F11 in the game to switch between windowed and full screen.',
].join('\n');

process.stdout.write(body + '\n\n' + footer + '\n');
