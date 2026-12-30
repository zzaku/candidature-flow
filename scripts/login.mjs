import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const name = 'local.candidatureflow.server',
  dir = resolve(homedir(), 'Library/LaunchAgents'),
  file = resolve(dir, name + '.plist');
const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${name}</string>
<key>RunAtLoad</key><true/>
<key>WorkingDirectory</key><string>${xml(root)}</string>
<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>--import</string><string>tsx</string><string>server/index.ts</string></array>
</dict></plist>`;
const action = process.argv[2] || 'preview';
if (action === 'preview') process.stdout.write(plist);
else if (process.platform !== 'darwin') throw Error('macOS requis');
else if (action === 'install') {
  if (!existsSync(resolve(root, 'dist/index.html'))) throw Error('Compilation requise');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, plist, { mode: 0o600, flag: 'wx' });
  console.log('Démarrage à la prochaine ouverture de session.');
} else if (action === 'remove') {
  if (existsSync(file)) {
    try {
      execFileSync('/bin/launchctl', ['bootout', 'gui/' + process.getuid() + '/' + name], {
        stdio: 'ignore',
      });
    } catch {}
    unlinkSync(file);
  }
  console.log('Démarrage automatique désactivé. Vérifie le processus actif.');
} else throw Error('Utilise preview, install ou remove');
