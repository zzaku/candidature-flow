import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import { chromium } from 'playwright-core';
process.env.DOTENV_CONFIG_PATH = '/dev/null';
for (const key of Object.keys(process.env))
  if (/^(SMTP_|MAIL_|ANTHROPIC_|AUTHORIZED_|AI_|FRANCE_TRAVAIL|GMAIL_|OUTLOOK_|IDFM_|LBB_)/.test(key))
    delete process.env[key];
if (!process.env.FLOW_TEST_CHILD || (process.env.NODE_TEST_CONTEXT && process.argv[1]?.endsWith('.test.mjs')))
  process.env.FLOW_DATA = mkdtempSync(tmpdir() + '/flow-offline-');
process.env.FLOW_TEST_CHILD = '1';
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const input = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = input?.host ?? (typeof args[1] === 'string' ? args[1] : undefined);
  if (host && !['localhost', '127.0.0.1', '::1'].includes(host)) throw Error('Network disabled for tests');
  return connect.apply(this, args);
};
const launch = chromium.launch.bind(chromium);
chromium.launch = (options = {}) =>
  launch({
    ...options,
    args: [
      ...(options.args || []),
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=localhost;127.0.0.1',
    ],
  });
process.env.NODE_OPTIONS = '--import=./tests/offline.mjs';
