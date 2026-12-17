#!/usr/bin/env node
/**
 * Finds and removes the whitespace-hidden JS loader that was force-pushed to
 * every WebDrop branch (Oct 2026 and 2026-12-14). Node standard library only.
 *
 * How the loader hides:
 *   - It is appended to the LAST line of a source file after ~2000 spaces, so
 *     editors and GitHub diffs show an empty-looking line.
 *   - The forged commit copies the original message, author and date.
 *   - ESM files also get two lines at the top so the payload can `require`:
 *       import { createRequire } from 'module';
 *       const require = createRequire(import.meta.url);
 *   - The payload starts by assigning a short id string to global.o, unscrambles a string table
 *     (seeded char shuffle, String.fromCharCode(127) separator), silences
 *     every console method, then reads an Ethereum transaction from a fixed
 *     wallet, follows it to a BNB Chain transaction, XOR-decrypts its input and
 *     eval()s it. Variable names change between versions; the layout doesn't.
 *
 * Usage (from anywhere):
 *   node scan-loader.mjs all [--roots ~,/opt] [--json out.json]
 *   node scan-loader.mjs fs [paths...]        files on disk
 *   node scan-loader.mjs git [repos...]       every blob in every commit/ref/reflog/unreachable
 *   node scan-loader.mjs system               persistence + running processes + C2 connections
 *   node scan-loader.mjs clean-git --repo <dir> --branch <name> [--remote origin]
 *        [--github | --restore-from <sha>] [--message <subject>] [--push]
 *   node scan-loader.mjs clean-fs <paths...> [--apply] [--include-deps]
 *   node scan-loader.mjs selftest
 *
 * Exit code: 0 clean, 1 findings, 2 error. Nothing is changed without
 * clean-fs --apply or clean-git; clean-git never force-pushes.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Indicators are split or written as regex so this file never matches itself.
const WALLET = ['596dcc9fda8753', '09ff85eba09cf5a97d'].join('');
const XOR_KEY = ['8l%Sljl>', 'J>U61O,n'].join('');
const C2_HOSTS = [
  'ethereum-rpc|publicnode.com',
  'eth|drpc.org',
  'eth-mainnet|public.blastapi.io',
  'rpc|mevblocker.io',
  'bsc-dataseed|binance.org',
  'bsc-rpc|publicnode.com',
].map(h => h.replace('|', '.'));
// Any horizontal whitespace, including NBSP and other Unicode spaces.
const PAD = /[^\S\r\n]{200,}(?=\S)/;
const OBFUSCATED_TAIL =
  /eval\(|Function\(|atob\(|fromCharCode|global\s*[.[]|_\$_[0-9a-f]{4}/;
// Only the start of the tail decides, so a long minified line can't escalate.
const loaderTail = tail => OBFUSCATED_TAIL.test(tail.slice(0, 2048));
const WALLET_RE = new RegExp(WALLET, 'i');
const RULES = [
  ['loader-marker', /\bglobal\.o\s*=\s*['"][^'"\n]{1,40}['"]/],
  ['eval-global', /\beval\(\s*["']global\./],
  ['eval-base64', /\beval\([^)\n]{0,60}atob\(\s*['"][A-Za-z0-9+/=]{1000,}/],
  ['shuffle-table', /_\$_[0-9a-f]{4}=\(function\(\w,\w\)\{var \w=\w\.length/],
  ['helper-names', /_\$jsoPow|_\$af5301\d/],
];
const SHIM1 = /^import \{ createRequire \} from ['"](node:)?module['"];?\s*$/;
const SHIM2 = /^const require = createRequire\(import\.meta\.url\);?\s*$/;
const EXTS = new Set(
  '.js .mjs .cjs .ts .mts .cts .jsx .tsx .vue .svelte .html .json'.split(' '),
);
const MAX_BYTES = 10 * 1024 * 1024;
const HOME = os.homedir();
// Never run hooks, fsmonitor or ext:: transports from a repo we inspect;
// unquoted paths so non-ASCII names keep their extension.
const G = [
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'core.quotePath=false',
];
let oversized = 0;

const sevRank = { critical: 3, high: 2, medium: 1, low: 0 };

/** Findings for one file's text. Each: {rule, severity, line, col, excerpt}. */
export function scanText(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const pad = PAD.exec(line);
    if (pad) {
      const tail = line.slice(pad.index + pad[0].length);
      out.push({
        rule: 'padded-code',
        // Plain padding is reported for review only; it is never auto-cleaned.
        severity: loaderTail(tail) ? 'critical' : 'medium',
        line: i + 1,
        col: pad.index + 1,
        excerpt: `${line
          .slice(Math.max(0, pad.index - 40), pad.index)
          .trim()} [${pad[0].length} blanks] ${tail.slice(0, 40)}…`,
      });
    }
    for (const [rule, re] of RULES) {
      const m = re.exec(line);
      if (m)
        out.push({
          rule,
          severity: 'critical',
          line: i + 1,
          col: m.index + 1,
          excerpt: m[0].slice(0, 60),
        });
    }
    const w = WALLET_RE.exec(line);
    if (w)
      out.push({
        rule: 'ioc-wallet',
        severity: 'critical',
        line: i + 1,
        col: w.index + 1,
        excerpt: WALLET,
      });
    const k = line.indexOf(XOR_KEY);
    if (k >= 0)
      out.push({
        rule: 'ioc-xor-key',
        severity: 'critical',
        line: i + 1,
        col: k + 1,
        excerpt: XOR_KEY,
      });
  }
  const hosts = C2_HOSTS.filter(h => text.includes(h));
  if (hosts.length >= 2)
    out.push({
      rule: 'blockchain-c2',
      // Web3 code can list RPC nodes legitimately; with obfuscation it can't.
      severity: out.length ? 'critical' : 'medium',
      line: 0,
      col: 0,
      excerpt: hosts.join(', '),
    });
  if (out.length) {
    for (let i = 0; i + 1 < lines.length; i++)
      if (SHIM1.test(lines[i]) && SHIM2.test(lines[i + 1]))
        out.push({
          rule: 'require-shim',
          severity: 'low',
          line: i + 1,
          col: 1,
          excerpt: lines[i],
        });
  }
  return out;
}

/**
 * The file without the loader: loader-like padded tails cut off and the
 * injected require shim dropped. The injector turns a final `}` into `};`;
 * dropSemicolon undoes that, but `};` is valid JS, so it is off by default
 * and only used when a known clean commit proves which form was there.
 */
export function sanitize(text, { dropSemicolon = false } = {}) {
  const lines = text.split('\n');
  const out = [];
  let cut = false;
  for (const line of lines) {
    const pad = PAD.exec(line);
    if (pad && loaderTail(line.slice(pad.index + pad[0].length))) {
      const cr = line.endsWith('\r') ? '\r' : '';
      let head = line.slice(0, pad.index).replace(/[^\S\r\n]+$/, '');
      if (dropSemicolon) head = head.replace(/\}\s*;$/, '}');
      out.push(head + cr);
      cut = true;
    } else out.push(line);
  }
  if (!cut) return text;
  const i = out.findIndex(
    (l, j) => SHIM1.test(l) && SHIM2.test(out[j + 1] ?? ''),
  );
  if (i >= 0) out.splice(i, 2);
  return out.join('\n');
}

// Critical findings are this loader; medium ones need a human look.
const isInfected = findings => findings.some(f => f.severity === 'critical');
const isSuspicious = findings => findings.some(f => sevRank[f.severity] >= 1);

function looksBinary(buf) {
  return buf.subarray(0, 8192).includes(0);
}

function git(repo, args, opts = {}) {
  const r = spawnSync('git', [...G, '-C', repo, ...args], {
    encoding: opts.buffer ? undefined : 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    input: opts.input,
    env: opts.env,
  });
  if (r.status !== 0 && !opts.allowFail)
    throw new Error(
      `git ${args.join(' ')} (${repo}): ${String(r.stderr).trim()}`,
    );
  return r.status === 0 ? r.stdout : opts.buffer ? Buffer.alloc(0) : '';
}

// ───────────────────────────── filesystem ─────────────────────────────

// macOS privacy-protected or huge cache folders; LaunchAgents are checked by `system`.
const SKIP_DIRS = new Set(['.git', '_cacache', 'DerivedData', 'CoreSimulator']);
const skipPath = p =>
  p.startsWith(path.join(HOME, 'Library') + path.sep) &&
  !p.startsWith(path.join(HOME, 'Library', 'Application Support'));

/** Walks roots; returns {findings, repos, scanned}. Symlinks are not followed. */
export function scanFs(roots, { onProgress } = {}) {
  const findings = [];
  const repos = new Set();
  let scanned = 0;
  const stack = [];
  for (const r of roots.map(r => path.resolve(r))) {
    const st = fs.lstatSync(r); // a missing root throws: never report it clean
    if (st.isDirectory()) stack.push(r);
    else if (st.isFile()) {
      scanned++;
      const f = scanFile(r);
      if (f.length) findings.push({ path: r, findings: f });
    }
  }
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.name === '.git') repos.add(dir);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !skipPath(p)) stack.push(p);
      } else if (e.isFile() && EXTS.has(path.extname(e.name).toLowerCase())) {
        const f = scanFile(p);
        scanned++;
        if (onProgress && scanned % 50000 === 0) onProgress(scanned, p);
        if (f.length) findings.push({ path: p, findings: f });
      }
    }
  }
  return { findings, repos: [...repos], scanned };
}

function scanFile(p) {
  try {
    if (fs.statSync(p).size > MAX_BYTES) {
      oversized++;
      return [];
    }
    const buf = fs.readFileSync(p);
    return looksBinary(buf) ? [] : scanText(buf.toString('utf8'));
  } catch {
    return [];
  }
}

// ──────────────────────────────── git ─────────────────────────────────

/** Reads blobs by sha in byte-capped batches; calls onBlob(sha, text). */
function readBlobs(repo, shas, onBlob) {
  if (!shas.length) return;
  const check = git(repo, ['cat-file', '--batch-check'], {
    input: shas.join('\n') + '\n',
  });
  const wanted = [];
  for (const line of check.split('\n')) {
    const [sha, type, size] = line.split(' ');
    if (type !== 'blob') continue;
    if (+size <= MAX_BYTES) wanted.push([sha, +size]);
    else oversized++;
  }
  for (let i = 0; i < wanted.length; ) {
    const batch = [];
    let bytes = 0;
    while (i < wanted.length && (bytes < 32e6 || !batch.length)) {
      batch.push(wanted[i][0]);
      bytes += wanted[i][1];
      i++;
    }
    const buf = git(repo, ['cat-file', '--batch'], {
      input: batch.join('\n') + '\n',
      buffer: true,
    });
    let off = 0;
    while (off < buf.length) {
      const nl = buf.indexOf(10, off);
      if (nl < 0) break;
      const [sha, type, size] = buf.subarray(off, nl).toString().split(' ');
      if (type === 'missing' || !Number.isFinite(+size)) {
        off = nl + 1; // pruned since --batch-check (e.g. concurrent gc)
        continue;
      }
      const body = buf.subarray(nl + 1, nl + 1 + +size);
      off = nl + 2 + +size;
      if (!looksBinary(body)) onBlob(sha, body.toString('utf8'));
    }
  }
}

const RISKY_CONFIG =
  /^(core\.(fsmonitor|sshcommand|pager|editor|hookspath|gitproxy|askpass)|credential\.(.+\.)?helper|include(if)?\..*path|extensions\.worktreeconfig|filter\..*\.(smudge|clean|process)|diff\..*\.(command|textconv)|remote\..*\.(uploadpack|receivepack)|alias\..*)\s/i;
// --local turns includes off by default; an included file could hide a command.
const riskyConfig = repo =>
  git(repo, ['config', '--local', '--includes', '--list', '-z'], {
    allowFail: true,
  })
    .split('\0')
    .map(kv => kv.replace('\n', ' '))
    .filter(kv => RISKY_CONFIG.test(kv + ' '));

/** Everything about one repository: infected blobs, commits, tips, hooks, config. */
export function scanRepo(repo) {
  const me = git(repo, ['config', 'user.email'], { allowFail: true })
    .trim()
    .toLowerCase();
  const blobPaths = new Map();
  const objects = git(repo, ['rev-list', '--all', '--reflog', '--objects']);
  for (const line of objects.split('\n')) {
    const sp = line.indexOf(' ');
    if (sp < 0) continue;
    const p = line.slice(sp + 1);
    if (!EXTS.has(path.extname(p).toLowerCase())) continue;
    const sha = line.slice(0, sp);
    if (!blobPaths.has(sha)) blobPaths.set(sha, new Set());
    blobPaths.get(sha).add(p);
  }
  const fsck = git(
    repo,
    ['fsck', '--unreachable', '--no-reflogs', '--no-progress'],
    { allowFail: true },
  );
  for (const m of fsck.matchAll(/^unreachable blob ([0-9a-f]{40})$/gm))
    if (!blobPaths.has(m[1])) blobPaths.set(m[1], new Set(['(unreachable)']));

  const infected = new Map(); // sha -> {paths, findings}
  readBlobs(repo, [...blobPaths.keys()], (sha, text) => {
    const f = scanText(text);
    if (isInfected(f))
      infected.set(sha, { paths: [...blobPaths.get(sha)], findings: f });
  });

  // Commits whose tree holds an infected blob at a path its parent didn't have.
  const commits = new Map();
  for (const [sha, info] of infected) {
    const log = git(
      repo,
      [
        'log',
        '--all',
        '--reflog',
        '--format=%H%x09%an%x09%ae%x09%aI%x09%s',
        `--find-object=${sha}`,
      ],
      { allowFail: true },
    );
    for (const line of log.split('\n').filter(Boolean)) {
      const [c, an, ae, date, subject] = line.split('\t');
      const files = info.paths.filter(
        p =>
          git(repo, ['rev-parse', `${c}:${p}`], { allowFail: true }).trim() ===
          sha,
      );
      if (!files.length) continue; // this commit removed it
      const entry = commits.get(c) ?? {
        commit: c,
        author: an,
        email: ae,
        date,
        subject,
        files: [],
      };
      entry.files.push(...files);
      commits.set(c, entry);
    }
  }
  for (const c of commits.values()) {
    const refs = git(
      repo,
      ['for-each-ref', '--contains', c.commit, '--format=%(refname)'],
      { allowFail: true },
    )
      .split('\n')
      .filter(Boolean);
    c.refs = refs.map(r => r.replace(/^refs\/(heads|remotes|tags)\//, ''));
    c.pushed = refs.some(r => r.startsWith('refs/remotes/'));
    c.mine = !!me && c.email.toLowerCase() === me;
  }

  const tips = [];
  const refs = git(repo, ['for-each-ref', '--format=%(refname) %(objectname)']);
  for (const line of refs.split('\n').filter(Boolean)) {
    const [ref, sha] = line.split(' ');
    if (ref.endsWith('/HEAD')) continue;
    const tree = git(repo, ['ls-tree', '-r', sha], { allowFail: true });
    const files = [...tree.matchAll(/^\S+ blob ([0-9a-f]{40})\t(.+)$/gm)]
      .filter(m => infected.has(m[1]))
      .map(m => m[2]);
    if (files.length)
      tips.push({ ref: ref.replace(/^refs\//, ''), sha, files });
  }

  const gitDir = path.resolve(
    repo,
    git(repo, ['rev-parse', '--git-common-dir']).trim(),
  );
  // Read the repo's real hooksPath: G overrides it for every other call.
  const hooksDir =
    spawnSync(
      'git',
      ['-C', repo, 'config', '--type=path', '--get', 'core.hooksPath'],
      { encoding: 'utf8' },
    ).stdout.trim() || path.join(gitDir, 'hooks');
  const hooks = [];
  try {
    for (const h of fs.readdirSync(path.resolve(repo, hooksDir))) {
      if (h.endsWith('.sample')) continue;
      const p = path.resolve(repo, hooksDir, h);
      hooks.push({ path: p, findings: scanFile(p) });
    }
  } catch {}
  const config = riskyConfig(repo);

  return {
    repo,
    infectedBlobs: infected.size,
    commits: [...commits.values()],
    tips,
    hooks,
    config,
  };
}

// ─────────────────────────────── system ───────────────────────────────

const SUSPICIOUS_CMD =
  /\bnode\b.*\s-e\b|\bnode\b.*--(require|import)\b|curl[^|\n]*\|\s*(ba|z)?sh|base64\s+(-d|--decode)|eval\s+"\$\(|\b(npx|bunx)\s+-y\b|NODE_OPTIONS/;

export async function scanSystem() {
  const out = [];
  const add = (kind, where, detail, severity = 'medium') =>
    out.push({ kind, where, detail, severity });

  if (process.env.NODE_OPTIONS)
    add('env', 'NODE_OPTIONS', process.env.NODE_OPTIONS, 'high');

  for (const f of [
    '.zshrc',
    '.zprofile',
    '.zshenv',
    '.zlogin',
    '.bashrc',
    '.bash_profile',
    '.profile',
    '.config/fish/config.fish',
  ]) {
    const p = path.join(HOME, f);
    let text;
    try {
      text = fs.readFileSync(p, 'utf8');
    } catch {
      continue;
    }
    for (const f2 of scanText(text))
      add('shell-rc', `${p}:${f2.line}`, f2.rule, f2.severity);
    text.split('\n').forEach((l, i) => {
      if (SUSPICIOUS_CMD.test(l))
        add('shell-rc', `${p}:${i + 1}`, l.trim().slice(0, 160));
    });
  }

  const agentDirs = [
    path.join(HOME, 'Library/LaunchAgents'),
    '/Library/LaunchAgents',
    '/Library/LaunchDaemons',
  ];
  for (const d of agentDirs) {
    let names = [];
    try {
      names = fs.readdirSync(d);
    } catch {
      continue;
    }
    for (const n of names.filter(n => n.endsWith('.plist'))) {
      const p = path.join(d, n);
      const r = spawnSync('plutil', ['-convert', 'json', '-o', '-', p], {
        encoding: 'utf8',
      });
      let args = '';
      try {
        const j = JSON.parse(r.stdout);
        args = [j.Program, ...(j.ProgramArguments ?? [])]
          .filter(Boolean)
          .join(' ');
      } catch {
        args = '(unreadable)';
      }
      let recent = false;
      try {
        recent = fs.lstatSync(p).mtimeMs > Date.parse('2026-10-01');
      } catch {}
      const sus =
        /\b(node|npx|bun|deno|python3?|osascript|curl|wget)\b|\/tmp\/|\/Users\/[^/]+\/\.(?!local\b)/.test(
          args,
        );
      if (sus || recent)
        add('launchd', p, args.slice(0, 200), sus ? 'high' : 'low');
    }
  }

  const cron = spawnSync('crontab', ['-l'], { encoding: 'utf8' });
  for (const l of (cron.stdout || '').split('\n'))
    if (l.trim() && !l.startsWith('#'))
      add('crontab', 'crontab -l', l, SUSPICIOUS_CMD.test(l) ? 'high' : 'low');

  for (const key of [
    'core.hooksPath',
    'init.templateDir',
    'core.fsmonitor',
    'core.sshCommand',
  ]) {
    const v = spawnSync('git', ['config', '--global', '--get', key], {
      encoding: 'utf8',
    }).stdout.trim();
    if (v) add('git-global', key, v, 'medium');
  }
  const aliases = spawnSync(
    'git',
    ['config', '--global', '--get-regexp', '^alias\\.'],
    { encoding: 'utf8' },
  ).stdout;
  for (const l of aliases.split('\n'))
    if (/\s!/.test(l)) add('git-global', 'alias', l, 'low');

  const ps = spawnSync('ps', ['-axo', 'pid=,lstart=,command='], {
    encoding: 'utf8',
  }).stdout;
  for (const l of ps.split('\n')) {
    if (!/\bnode\b/.test(l)) continue;
    if (SUSPICIOUS_CMD.test(l) || /global\.o|eval\(/.test(l))
      add('process', 'ps', l.trim().slice(0, 200), 'high');
  }

  const ips = new Map();
  for (const h of C2_HOSTS) {
    try {
      for (const a of await dns.lookup(h, { all: true })) ips.set(a.address, h);
    } catch {}
  }
  const lsof =
    spawnSync('lsof', ['-nP', '-iTCP', '-sTCP:ESTABLISHED'], {
      encoding: 'utf8',
    }).stdout || '';
  for (const l of lsof.split('\n')) {
    const m = /->\[?([0-9a-f.:]+?)\]?:(\d+)/i.exec(l);
    if (m && ips.has(m[1]))
      add(
        'network',
        l.split(/\s+/).slice(0, 2).join(' '),
        `connected to ${ips.get(m[1])} (${m[1]}:${m[2]})`,
        'critical',
      );
  }

  for (const d of [
    '.vscode/extensions',
    '.cursor/extensions',
    '.windsurf/extensions',
    '.vscode-insiders/extensions',
  ]) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(HOME, d));
    } catch {
      continue;
    }
    for (const n of names) {
      const p = path.join(HOME, d, n);
      try {
        if (fs.statSync(p).mtimeMs > Date.parse('2026-10-01'))
          add(
            'editor-extension',
            p,
            'installed or changed since 2026-10-01 (review)',
            'low',
          );
      } catch {}
    }
  }
  return out;
}

// ──────────────────────────────── clean ───────────────────────────────

function githubBefore(repo, remote, branch, tip) {
  const url = git(repo, ['remote', 'get-url', remote]).trim();
  const m = /github\.com[:/]([^/]+)\/(.+?)(\.git)?$/.exec(url);
  if (!m) throw new Error(`--github: ${remote} is not a GitHub remote`);
  const ref = encodeURIComponent(`refs/heads/${branch}`);
  const r = spawnSync(
    'gh',
    [
      'api',
      `repos/${m[1]}/${m[2]}/activity?activity_type=force_push&ref=${ref}&per_page=30`,
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error(`gh api failed: ${r.stderr.trim()}`);
  const hit = JSON.parse(r.stdout).find(a => a.after === tip);
  if (!hit)
    throw new Error(
      `no force-push to ${branch} with after=${tip.slice(
        0,
        7,
      )} in the activity log`,
    );
  return hit.before;
}

/**
 * Cleanup commit on top of <remote>/<branch> (never a force-push). With a
 * restore commit, the result must be byte-identical to it and every changed
 * file must be explained by the injection; otherwise it refuses.
 */
export function cleanGit({
  repo,
  branch,
  remote = 'origin',
  restoreFrom,
  github,
  push,
  message,
}) {
  // git parses a leading "-" as an option: --upload-pack=<cmd> would run <cmd>.
  if (!/^[\w.][\w.-]*$/.test(remote))
    throw new Error(`refusing: invalid remote name ${JSON.stringify(remote)}`);
  if (restoreFrom != null && !/^[0-9a-f]{7,40}$/i.test(restoreFrom))
    throw new Error('refusing: --restore-from must be a commit sha');
  const risky = riskyConfig(repo);
  if (risky.length)
    throw new Error(
      `refusing: repo config can run commands (${risky.join(
        '; ',
      )}); review .git/config first`,
    );
  git(repo, ['fetch', '--quiet', remote]);
  const tip = git(repo, [
    'rev-parse',
    `refs/remotes/${remote}/${branch}`,
  ]).trim();
  const tree = git(repo, ['ls-tree', '-r', tip]);
  const entries = [
    ...tree.matchAll(/^\S+ blob ([0-9a-f]{40})\t(.+)$/gm),
  ].filter(m => EXTS.has(path.extname(m[2]).toLowerCase()));
  const bad = [];
  readBlobs(repo, [...new Set(entries.map(m => m[1]))], (sha, text) => {
    if (isInfected(scanText(text)))
      for (const m of entries) if (m[1] === sha) bad.push({ path: m[2], text });
  });
  if (!bad.length) return { branch, tip, clean: true };

  const before =
    restoreFrom ?? (github ? githubBefore(repo, remote, branch, tip) : null);
  if (
    before &&
    !git(repo, ['cat-file', '-t', before], { allowFail: true }).trim()
  )
    git(repo, ['fetch', '--quiet', remote, before]);

  for (const b of bad) {
    b.clean = sanitize(b.text);
    if (before) {
      const orig = git(repo, ['show', `${before}:${b.path}`]);
      if (b.clean !== orig) b.clean = sanitize(b.text, { dropSemicolon: true });
      if (b.clean !== orig)
        throw new Error(
          `refusing: ${b.path} differs from ${before.slice(
            0,
            7,
          )} beyond the injection`,
        );
    }
    if (isInfected(scanText(b.clean)))
      throw new Error(`still infected after cleaning: ${b.path}`);
  }
  if (before) {
    const changed = git(repo, ['diff', '--name-only', before, tip])
      .split('\n')
      .filter(Boolean)
      .sort();
    const badPaths = bad.map(b => b.path).sort();
    if (changed.join('\n') !== badPaths.join('\n'))
      throw new Error(
        `refusing: ${before.slice(0, 7)}..${tip.slice(
          0,
          7,
        )} changes files beyond the injection: ${
          changed.filter(p => !badPaths.includes(p)).join(', ') ||
          badPaths.filter(p => !changed.includes(p)).join(', ')
        }`,
      );
  }

  // Plumbing on a private index: no checkout, so no smudge/clean filters,
  // hooks or line-ending conversion can run or alter the bytes.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loader-clean-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
  try {
    git(repo, ['read-tree', tip], { env });
    const modes = new Map(
      [...tree.matchAll(/^(\d+) blob [0-9a-f]{40}\t(.+)$/gm)].map(m => [
        m[2],
        m[1],
      ]),
    );
    for (const b of bad) {
      const sha = git(repo, ['hash-object', '-w', '--no-filters', '--stdin'], {
        input: b.clean,
      }).trim();
      git(
        repo,
        [
          'update-index',
          '--cacheinfo',
          `${modes.get(b.path)},${sha},${b.path}`,
        ],
        { env },
      );
    }
    const newTree = git(repo, ['write-tree'], { env }).trim();
    if (
      before &&
      newTree !== git(repo, ['rev-parse', `${before}^{tree}`]).trim()
    )
      throw new Error(`cleaned tree != ${before.slice(0, 7)} tree`);
    const body = [
      message ?? 'security: remove injected malicious loader',
      '',
      `${branch} at ${tip.slice(0, 7)} carried a whitespace-hidden JS loader`,
      '(global.o marker, blockchain-fetched eval payload) in:',
      ...bad.map(b => `- ${b.path}`),
      '',
      before
        ? `The tree now matches ${before.slice(
            0,
            7,
          )}, the commit before the force-push.`
        : 'Payload lines and the injected require shim were removed.',
    ].join('\n');
    const commit = git(repo, ['commit-tree', newTree, '-p', tip, '-F', '-'], {
      input: body,
    }).trim();
    let pushed = false;
    if (push) {
      // Fast-forward only: the push fails if the remote moved since the fetch.
      git(repo, ['push', '--quiet', remote, `${commit}:refs/heads/${branch}`]);
      pushed = true;
    } else {
      git(repo, [
        'branch',
        '-f',
        `security/clean-${branch.replace(/\//g, '-')}`,
        commit,
      ]);
    }
    return { branch, tip, before, commit, files: bad.map(b => b.path), pushed };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function cleanFs(paths, { apply, includeDeps }) {
  const qdir = path.join(
    HOME,
    '.loader-quarantine',
    new Date().toISOString().replace(/[:.]/g, '-'),
  );
  const results = [];
  for (const { path: p, findings } of scanFs(paths).findings) {
    if (!isInfected(findings)) continue;
    if (!includeDeps && p.split(path.sep).includes('node_modules')) {
      results.push({
        path: p,
        action:
          'skipped (dependency: delete node_modules and reinstall from a clean lockfile)',
      });
      continue;
    }
    if (!apply) {
      results.push({ path: p, action: 'would clean' });
      continue;
    }
    fs.mkdirSync(qdir, { recursive: true, mode: 0o700 });
    const id = createHash('sha256').update(p).digest('hex').slice(0, 12);
    const q = path.join(qdir, `${id}-${path.basename(p)}.quarantined.txt`);
    const text = fs.readFileSync(p, 'utf8');
    fs.writeFileSync(q, text, { mode: 0o400, flag: 'wx' });
    fs.appendFileSync(
      path.join(qdir, 'manifest.txt'),
      `${path.basename(q)}\t${p}\n`,
    );
    fs.writeFileSync(p, sanitize(text));
    results.push({
      path: p,
      action: isInfected(scanText(fs.readFileSync(p, 'utf8')))
        ? 'FAILED: still infected'
        : `cleaned (original in ${q})`,
    });
  }
  return results;
}

// ────────────────────────────── selftest ──────────────────────────────

function selftest() {
  const pad = ' '.repeat(2000);
  const payload = [
    'glo',
    "bal.o='1-2-x';var _$_",
    "ab12=(function(q,s){var f=q.length;return String.fromCharCode(127)})('',1);",
  ].join('');
  const wallet = WALLET.toUpperCase().replace(/^(.{6})/, m => m.toLowerCase());
  // [name, text, infected, suspicious]
  const cases = [
    ['plain file', 'const a = 1;\n', false, false],
    ['300 spaces then nothing', `x();${' '.repeat(300)}\n`, false, false],
    ['padded loader', `module.exports = {};${pad}${payload}\n`, true, true],
    ['NBSP padding', `run();${' '.repeat(300)}${payload}\n`, true, true],
    [
      'padded plain code: review only',
      `run();${pad}doSomething(1)\n`,
      false,
      true,
    ],
    [
      'minified line, loader word far in tail',
      `a();${pad}${'x'.repeat(5000)}eval(1)\n`,
      false,
      true,
    ],
    [
      'eval base64',
      `eval("glo"+atob('${'QUFB'.repeat(300)}'))`.replace(
        '"glo"',
        '"global.o=1;"',
      ),
      true,
      true,
    ],
    ['mixed-case wallet', `const to = '0x${wallet}';\n`, true, true],
    [
      'two RPC hosts alone: review only',
      `const rpc = ['${C2_HOSTS[0]}', '${C2_HOSTS[1]}'];\n`,
      false,
      true,
    ],
  ];
  let fail = 0;
  for (const [name, text, want, wantSus] of cases) {
    const f = scanText(text);
    if (isInfected(f) !== want || isSuspicious(f) !== wantSus) {
      fail++;
      console.log(
        `FAIL ${name}: infected=${isInfected(f)} suspicious=${isSuspicious(f)}`,
      );
    }
  }
  const expect = (name, got, want) => {
    if (got !== want) {
      fail++;
      console.log(`FAIL ${name}:`, JSON.stringify(got));
    }
  };
  const shim = `import { createRequire } from 'module';\nconst require = createRequire(import.meta.url);\n`;
  const esm = `${shim}import x from 'y';\nfunction main() {\n};${pad}${payload}\n`;
  expect(
    'sanitize keeps }; by default',
    sanitize(esm),
    `import x from 'y';\nfunction main() {\n};\n`,
  );
  expect(
    'sanitize dropSemicolon',
    sanitize(esm, { dropSemicolon: true }),
    `import x from 'y';\nfunction main() {\n}\n`,
  );
  expect(
    'sanitize CRLF',
    sanitize(`a();\r\nmain();${pad}${payload}\r\n`),
    'a();\r\nmain();\r\n',
  );
  expect(
    'sanitize leaves plain padding',
    sanitize(`s = 'a${pad}b';\nrun();${pad}${payload}\n`),
    `s = 'a${pad}b';\nrun();\n`,
  );
  expect(
    'sanitize keeps a legit shim when nothing was cut',
    sanitize(`${shim}run();\n`),
    `${shim}run();\n`,
  );
  for (const [name, args] of [
    ['option-like remote', { remote: '--upload-pack=x' }],
    ['option-like restore id', { restoreFrom: '--upload-pack=x' }],
  ]) {
    let msg = '';
    try {
      cleanGit({ repo: '/nonexistent', branch: 'main', ...args });
    } catch (e) {
      msg = e.message;
    }
    expect(`clean-git rejects ${name}`, msg.startsWith('refusing:'), true);
  }
  if (scanText(fs.readFileSync(new URL(import.meta.url), 'utf8')).length) {
    fail++;
    console.log('FAIL scanner matches itself');
  }
  console.log(
    fail ? `${fail} selftest case(s) failed` : 'selftest: all cases passed',
  );
  return fail ? 1 : 0;
}

// ───────────────────────────────── cli ────────────────────────────────

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) opts._.push(a);
    else if (
      [
        '--roots',
        '--json',
        '--repo',
        '--branch',
        '--remote',
        '--restore-from',
        '--message',
      ].includes(a)
    ) {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--'))
        throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else opts[a.slice(2)] = true;
  }
  return opts;
}

const expand = p =>
  p === '~' || p.startsWith('~/') ? path.join(HOME, p.slice(1)) : p;

function printFs(res) {
  const inf = res.findings.filter(f => isInfected(f.findings));
  const rev = res.findings.filter(
    f => !isInfected(f.findings) && isSuspicious(f.findings),
  );
  console.log(
    `\n== Files on disk: ${res.scanned} scanned, ${inf.length} infected, ${rev.length} to review, ${oversized} over 10 MB not scanned`,
  );
  for (const [label, list] of [
    ['INFECTED', inf],
    ['review', rev],
  ])
    for (const { path: p, findings } of list)
      for (const f of findings)
        console.log(
          `  ${label} [${f.severity}] ${p}:${f.line}:${f.col} ${f.rule}  ${f.excerpt}`,
        );
}

const repoDirty = r =>
  r.infectedBlobs > 0 ||
  r.tips.length > 0 ||
  r.hooks.some(h => isInfected(h.findings));

function printRepo(r) {
  const flag = r.tips.length
    ? 'INFECTED (branch tips)'
    : repoDirty(r)
    ? 'INFECTED (history only)'
    : 'clean';
  console.log(
    `\n== git ${r.repo}: ${flag} (${r.infectedBlobs} infected blobs)`,
  );
  for (const t of r.tips)
    console.log(`  tip ${t.ref} ${t.sha.slice(0, 7)}: ${t.files.join(', ')}`);
  for (const c of r.commits)
    console.log(
      `  commit ${c.commit.slice(0, 7)} ${c.date} ${c.author}${
        c.mine ? ' (YOU)' : ''
      }${c.pushed ? ' pushed' : ' local-only'} "${c.subject}"\n    files: ${[
        ...new Set(c.files),
      ].join(', ')}\n    on: ${
        c.refs.join(', ') || '(no ref: reflog/unreachable only)'
      }`,
    );
  for (const h of r.hooks)
    console.log(
      `  hook ${h.path}${
        isInfected(h.findings) ? ' INFECTED' : ' (review: not a sample)'
      }`,
    );
  for (const c of r.config)
    console.log(`  config (can run code, review): ${c}`);
  if (oversized)
    console.log(`  ${oversized} blobs/files over 10 MB not scanned so far`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const o = parseArgs(rest);
  const report = { cmd, at: new Date().toISOString() };
  let dirty = false;
  if (cmd === 'selftest') return selftest();
  if (cmd === 'fs' || cmd === 'all') {
    const roots = (o._.length ? o._ : (o.roots ?? HOME).split(',')).map(expand);
    console.error(`scanning files under ${roots.join(', ')} …`);
    const res = scanFs(roots, {
      onProgress: (n, p) => console.error(`  ${n} files… ${p}`),
    });
    report.fs = res;
    printFs(res);
    dirty ||= res.findings.some(f => isSuspicious(f.findings));
    if (cmd === 'all') o.repos = res.repos;
  }
  if (cmd === 'git' || cmd === 'all') {
    const repos =
      cmd === 'git' ? (o._.length ? o._ : ['.']).map(expand) : o.repos;
    report.git = [];
    for (const repo of repos) {
      try {
        const r = scanRepo(repo);
        report.git.push(r);
        printRepo(r);
        dirty ||= repoDirty(r);
      } catch (e) {
        console.log(`\n== git ${repo}: ERROR ${e.message}`);
        report.errors = (report.errors ?? 0) + 1;
      }
    }
  }
  if (cmd === 'system' || cmd === 'all') {
    const s = await scanSystem();
    report.system = s;
    console.log(`\n== System (${s.length} items to review)`);
    for (const i of s.sort((a, b) => sevRank[b.severity] - sevRank[a.severity]))
      console.log(`  [${i.severity}] ${i.kind} ${i.where}: ${i.detail}`);
    dirty ||= s.some(i => sevRank[i.severity] >= 2);
  }
  if (cmd === 'clean-git') {
    if (!o.repo || !o.branch)
      throw new Error('clean-git needs --repo and --branch');
    const r = cleanGit({
      repo: expand(o.repo),
      branch: o.branch,
      remote: o.remote,
      restoreFrom: o['restore-from'],
      github: o.github,
      push: o.push,
      message: o.message,
    });
    report.clean = r;
    console.log(JSON.stringify(r, null, 2));
  }
  if (cmd === 'clean-fs') {
    const r = cleanFs(o._.map(expand), {
      apply: o.apply,
      includeDeps: o['include-deps'],
    });
    report.clean = r;
    for (const x of r) console.log(`  ${x.path}: ${x.action}`);
    dirty = r.some(x => !x.action.startsWith('cleaned'));
  }
  if (!report.fs && !report.git && !report.system && !report.clean) {
    console.log(
      fs.readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0],
    );
    return 2;
  }
  if (o.json) fs.writeFileSync(expand(o.json), JSON.stringify(report, null, 2));
  return dirty ? 1 : report.errors ? 2 : 0;
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('scan-loader.mjs')
)
  main().then(
    code => process.exit(code),
    e => {
      console.error(`error: ${e.message}`);
      process.exit(2);
    },
  );
