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
// Mock portal servers may leave review windows open. Close their browsers
// before exiting, including when a test assertion aborts a batch.
const server = process.argv[1]?.endsWith('/server/index.ts');
const browsers = new Set();
if (server)
  process.once('SIGTERM', async () => {
    await Promise.allSettled([...browsers].map((browser) => browser.close()));
    process.exit(0);
  });
chromium.launch = async (options = {}) => {
  const browser = await launch({
    ...options,
    handleSIGTERM: !server,
    args: [
      ...(options.args || []),
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=localhost;127.0.0.1',
    ],
  });
  if (server) {
    browsers.add(browser);
    browser.once('disconnected', () => browsers.delete(browser));
  }
  return browser;
};
process.env.NODE_OPTIONS = '--import=./tests/offline.mjs';
