#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const webRoot = join(root, 'apps/web');
const signallingRoot = join(root, 'apps/signalling');
const filename = 'resume-fixture.bin';
const size = 32 * 1024 * 1024;
const iceDiagnostic =
  'WebRTC never reached mid-transfer progress. Check local ICE connectivity or disable VPN egress (local E2E disables Cloudflare TURN because Chromium CDP cannot sever TURN-TCP failover).';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const children = [];
const pipes = [];
let scratch;
let failure;
let offline = false;
let cleanupPromise;

// Only script-authored diagnostics are safe to print.
class TestFailure extends Error {}

function fail(message) {
  failure ??= new TestFailure(message);
}

function check() {
  if (failure) throw failure;
}

async function waitFor(message, probe, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  do {
    check();
    const result = await probe();
    check();
    if (result) return result;
    await pause(50);
  } while (Date.now() < deadline);
  throw new TestFailure(message);
}

function browserBinary() {
  if (process.env.CHROME_BIN) {
    if (existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
    throw new TestFailure('CHROME_BIN must point to a Chromium browser executable.');
  }
  for (const name of ['Brave Browser', 'Google Chrome', 'Chromium']) {
    const path = `/Applications/${name}.app/Contents/MacOS/${name}`;
    if (existsSync(path)) return path;
  }
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
    const found = spawnSync('which', [name], { encoding: 'utf8' });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  throw new TestFailure('Install Brave, Chrome, or Chromium, or set CHROME_BIN to its executable.');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => (error ? reject(error) : resolve(port)));
    });
  });
}

function start(label, binary, args, options) {
  check();
  // A process group includes subprocesses spawned by tsx and Chromium.
  const child = spawn(binary, args, { stdio: 'ignore', ...options, detached: true });
  children.push(child);
  child.once('error', () => fail(`${label} could not start. Check the executable and local dependencies.`));
  child.once('exit', () => {
    if (!cleanupPromise) fail(`${label} exited early. Check its local configuration.`);
  });
  return child;
}

function signalGroup(child, signal) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function cleanup() {
  cleanupPromise ??= (async () => {
    for (const pipe of pipes) pipe.destroy();
    for (const child of children) {
      try {
        signalGroup(child, 'SIGTERM');
      } catch {}
    }
    if (children.length) await pause(1_000);
    for (const child of children) {
      try {
        signalGroup(child, 'SIGKILL');
      } catch {}
    }
    if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  })();
  return cleanupPromise;
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    fail(`Received ${signal}.`);
    process.exitCode ??= code;
    void cleanup().catch(() => console.error('Could not clean up the E2E run.'));
  });
}

async function get(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
    return response.ok ? response : null;
  } catch {
    return null;
  }
}

function connect(label, input, output) {
  pipes.push(input, output);
  let id = 0;
  const pending = new Map();
  const handlers = new Map();
  function disconnect(message) {
    if (!cleanupPromise) fail(message);
    for (const settle of pending.values()) settle({});
  }
  for (const pipe of [input, output]) {
    pipe.on('error', () => disconnect(`${label} CDP pipe failed.`));
    pipe.once('close', () => disconnect(`${label} CDP pipe closed early.`));
  }

  let buffered = Buffer.alloc(0);
  output.on('data', chunk => {
    buffered = buffered.length ? Buffer.concat([buffered, chunk]) : chunk;
    let delimiter;
    while ((delimiter = buffered.indexOf(0)) !== -1) {
      const frame = buffered.subarray(0, delimiter);
      buffered = buffered.subarray(delimiter + 1);
      try {
        const message = JSON.parse(frame.toString('utf8'));
        if (message.id) pending.get(message.id)?.(message);
        else handlers.get(message.method)?.(message.params);
      } catch {
        disconnect(`${label} CDP message could not be processed.`);
        return;
      }
    }
  });

  return {
    on: (event, handler) => handlers.set(event, handler),
    call(method, params = {}, sessionId) {
      check();
      return new Promise((resolve, reject) => {
        const requestId = ++id;
        const timer = setTimeout(() => settle({}), 10_000);
        function settle({ result, error }) {
          clearTimeout(timer);
          pending.delete(requestId);
          if (error || !result) reject(new TestFailure(`${label} CDP ${method} failed.`));
          else resolve(result);
        }
        pending.set(requestId, settle);
        try {
          input.write(JSON.stringify({ id: requestId, method, params, sessionId }) + '\0', 'utf8');
        } catch {
          settle({});
        }
      });
    },
  };
}

const cloudDomains = ['googleapis.com', 'firebaseio.com', 'firebaseapp.com'];
const transferWarnings = [
  'transfer: source read failed',
  'transfer: short source read',
  'transfer: sink write failed',
  'transfer: sink save failed',
  'transfer: remote cancel',
  'transfer: resume token mismatch',
];

async function openBrowser(binary, label, origin, downloadPath) {
  const profile = join(scratch, label);
  const child = start(label, binary, [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    `--user-data-dir=${profile}`,
    '--remote-debugging-pipe',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const cdp = connect(label, child.stdio[3], child.stdio[4]);
  const { targetId } = await waitFor(`${label} did not open a browser tab.`, async () =>
    (await cdp.call('Target.getTargets')).targetInfos.find(target => target.type === 'page'),
  );
  const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => cdp.call(method, params, sessionId);

  cdp.on('Network.requestWillBeSent', ({ request }) => {
    const { hostname } = new URL(request.url);
    if (cloudDomains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))) {
      fail(`${label} attempted a Google API or Firebase request. Check the Vite Firebase env overrides.`);
    }
  });
  cdp.on('Runtime.exceptionThrown', () => fail(`${label} threw an uncaught JavaScript exception.`));
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => {
    const values = args.map(arg => typeof arg.value === 'string' ? arg.value : '');
    const warning = transferWarnings.find(prefix => values.some(value => value.startsWith(prefix)));
    if (warning) fail(`${label} logged ${warning}.`);
    else if (type === 'error') fail(`${label} logged console.error.`);
    else if (type === 'warning') {
      if (values.some(value => /^\[(cloud|session)\]/.test(value))) {
        fail(`${label} logged a cloud or session warning. Check the Vite Firebase env overrides.`);
      } else if (!offline || values[0] !== 'signalling: rejoin failed') {
        fail(`${label} logged an unexpected console.warn.`);
      }
    }
  });
  await call('Network.enable');
  await call('Network.setBlockedURLs', {
    urls: cloudDomains.flatMap(domain => [`*://${domain}/*`, `*://*.${domain}/*`]),
  });
  await call('Runtime.enable');
  await call('Page.enable');
  if (downloadPath) {
    await cdp.call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath });
  }

  const page = await call('Page.navigate', { url: origin });
  if (page.errorText) throw new TestFailure(`${label} could not load the Vite page.`);
  const evaluate = async expression => {
    const { result, exceptionDetails } = await call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw new TestFailure(`${label} could not evaluate the E2E page action.`);
    return result.value;
  };
  return { call, evaluate };
}

const pairButton = `[...document.querySelectorAll('div.row button')]
  .find(button => button.textContent.trim() === 'pair')`;
const select = selector => `document.querySelector(${JSON.stringify(selector)})`;
const pinInput = select('input[aria-label="PIN"]');
const fileInput = 'input[type="file"][multiple][aria-label^="Choose files for "]';
const bell = select('button.bell-button');
const interrupted = select('p[role="status"].meta.interrupted');
const progress = select(`progress[aria-label="${filename} progress"]`);

async function click(tab, element, label) {
  await waitFor(`Could not click ${label}.`, () => tab.evaluate(`(() => {
    const button = ${element};
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`));
}

function transferView(tab) {
  return tab.evaluate(`({
    value: ${progress}?.value,
    interrupted: ${interrupted}?.textContent.startsWith('Interrupted'),
    outcome: [...document.querySelectorAll('.bell-menu p.meta')]
      .map(element => element.textContent)
      .find(text => text.startsWith(${JSON.stringify(filename)}))?.split(' · ').at(-1),
  })`);
}

function verifyOutcome(status, failed = 'The transfer ended without being verified.') {
  if (!status) return false;
  if (/^✓ (sent|received) and verified$/.test(status)) return true;
  if (status === 'Cancelled') throw new TestFailure('The transfer was Cancelled.');
  throw new TestFailure(failed);
}

const network = (tab, offline, throughput = -1) =>
  tab.call('Network.emulateNetworkConditions', {
    offline,
    latency: 0,
    downloadThroughput: offline ? 0 : throughput,
    uploadThroughput: offline ? 0 : throughput,
    // Chromium applies packet loss to WebRTC, including the open data channel.
    packetLoss: offline ? 100 : 0,
  });

async function run() {
  const binary = browserBinary();
  scratch = mkdtempSync(join(tmpdir(), 'webdrop-resume-'));
  const downloads = join(scratch, 'downloads');
  mkdirSync(downloads);
  const source = join(scratch, filename);
  const fixture = randomBytes(size);
  writeFileSync(source, fixture);
  const sha256 = data => createHash('sha256').update(data).digest('hex');
  const expected = sha256(fixture);

  const [sigPort, webPort] = await Promise.all([freePort(), freePort()]);
  const origin = `http://localhost:${webPort}`;
  const bin = join(root, 'node_modules/.bin');
  start('Signalling', join(bin, 'tsx'), ['src/server.ts'], {
    cwd: signallingRoot,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      DOTENV_CONFIG_OVERRIDE: '',
      PORT: String(sigPort),
      CORS_ORIGINS: origin,
      TRUST_PROXY_HOPS: '0',
      NODE_ENV: 'production',
      // Chromium CDP packetLoss emulation does not sever TURN-TCP failover, and local E2E should not spend paid TURN quota.
      CLOUDFLARE_TURN_KEY_ID: '',
      CLOUDFLARE_TURN_API_TOKEN: '',
    },
  });
  await waitFor('Local signalling did not become healthy. Check apps/signalling/.env.', async () =>
    (await (await get(`http://127.0.0.1:${sigPort}/health`))?.json())?.status === 'ok',
  );

  // Strip Google Fonts from the test document so every Google API request is unexpected.
  const viteConfig = join(scratch, 'vite.config.mjs');
  writeFileSync(viteConfig, String.raw`import base from ${JSON.stringify(join(webRoot, 'vite.config.ts'))};
export default {
  ...base,
  cacheDir: ${JSON.stringify(join(scratch, 'vite-cache'))},
  plugins: [...base.plugins, {
    name: 'webdrop-e2e-local-fonts',
    transformIndexHtml: html => html.replace(
      /<link\b[^>]*href="https:\/\/fonts\.(?:googleapis\.com|gstatic\.com)[^"]*"[^>]*>/g, ''
    ),
  }],
};`);
  start('Vite', join(bin, 'vite'), [
    '--port', String(webPort), '--strictPort', '--host', 'localhost',
    '--config', viteConfig, '--configLoader', 'runner',
  ], {
    cwd: webRoot,
    env: {
      ...process.env,
      VITE_SIGNALLING_URL: `http://127.0.0.1:${sigPort}`,
      VITE_FORCE_TURN_RELAY: '',
      VITE_FIREBASE_API_KEY: '',
      VITE_FIREBASE_AUTH_DOMAIN: '',
      VITE_FIREBASE_PROJECT_ID: '',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '',
      VITE_FIREBASE_APP_ID: '',
      VITE_USE_FIREBASE_EMULATORS: '',
    },
  });
  await waitFor('Local Vite did not become ready. Check the web workspace dependencies.', () => get(origin));

  const [sender, receiver] = await Promise.all([
    openBrowser(binary, 'Sender', origin),
    openBrowser(binary, 'Receiver', origin, downloads),
  ]);
  const tabs = [sender, receiver];
  for (const tab of tabs) {
    await waitFor('A browser did not discover its peer.', () => tab.evaluate(`
      !${select('[role="status"][aria-label="Finding devices"]')} && Boolean(${pairButton})
    `), 45_000);
    const guest = await tab.evaluate(`
      import('/src/services/firebase/index.ts').then(({ cloud }) => cloud === null)
    `);
    if (!guest) throw new TestFailure('Vite enabled Firebase. Check the empty Firebase env overrides.');
  }
  console.log('Both browsers discovered their peer with Firebase disabled.');

  await click(sender, pairButton, 'pair');
  const pin = await waitFor('The pairing PIN did not appear.', () => sender.evaluate(`
    ${select('p.pin')}?.textContent.trim().match(/^\\d{4}$/)?.[0]
  `));
  await waitFor('The receiver did not show its PIN input.', () => receiver.evaluate(`
    (() => {
      const input = ${pinInput};
      if (!input) return false;
      input.focus();
      return true;
    })()
  `));
  await receiver.call('Input.insertText', { text: pin });
  for (const tab of tabs) {
    await waitFor('Pairing did not produce a Trusted badge.', () =>
      tab.evaluate(`${select('span.badge')}?.textContent === 'Trusted'`),
    );
    await click(tab, select('section.pairing button.link'), 'pairing done');
    await click(tab, bell, 'notifications');
  }
  console.log('PIN pairing succeeded.');

  // Limit loopback throughput to keep the transfer in flight while CDP polls progress.
  await network(sender, false, 4 * 1024 * 1024);
  const { root: document } = await sender.call('DOM.getDocument');
  const { nodeId } = await sender.call('DOM.querySelector', { nodeId: document.nodeId, selector: fileInput });
  if (!nodeId) throw new TestFailure('The sender did not show its file input.');
  await sender.call('DOM.setFileInputFiles', { nodeId, files: [source] });
  await click(sender, select('button[aria-label^="Send "]'), 'send');
  await click(receiver, select('button.link.accept'), 'accept');

  await waitFor(iceDiagnostic, async () => {
    const { value, outcome } = await transferView(receiver);
    if (value >= 85 || verifyOutcome(outcome, iceDiagnostic)) {
      throw new TestFailure('The transfer progressed too far before the offline cut.');
    }
    return value > 0;
  });
  console.log('WebRTC transfer made partial progress. Cutting the sender network.');

  offline = true;
  await network(sender, true);
  for (const tab of tabs) {
    await waitFor('The CDP offline cut did not interrupt WebRTC. Check Chromium support for WebRTC network emulation.', async () => {
      const view = await transferView(tab);
      if (verifyOutcome(view.outcome)) throw new TestFailure('The transfer completed during the offline cut.');
      return view.interrupted;
    });
  }
  console.log('Both browsers showed Interrupted. Restoring the sender network.');

  await network(sender, false);
  offline = false;
  for (const tab of tabs) {
    await waitFor('The transfer did not resume and complete automatically.', async () =>
      verifyOutcome((await transferView(tab)).outcome), 60_000);
  }
  const saved = join(downloads, filename);
  await waitFor('The receiver did not finish downloading the file.', () =>
    statSync(saved, { throwIfNoEntry: false })?.size === size &&
    !readdirSync(downloads).some(name => name.endsWith('.crdownload')),
  );
  if (sha256(readFileSync(saved)) !== expected) {
    throw new TestFailure('The downloaded file SHA-256 did not match the original.');
  }
  check();
  console.log('Automatic resume succeeded. Both browsers verified the transfer and the downloaded SHA-256 matched.');
}

try {
  await run();
} catch (error) {
  const reason = failure ?? error;
  console.error(reason instanceof TestFailure ? reason.message : 'Unexpected failure in the WebRTC E2E runner.');
  process.exitCode ||= 1;
} finally {
  try {
    await cleanup();
  } catch {
    console.error('Could not clean up the E2E run.');
    process.exitCode ||= 1;
  }
}
