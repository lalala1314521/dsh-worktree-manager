/**
 * Worktree Manager — Codex-style managed Git worktrees for DeepSeek Harness.
 *
 * Host half. It owns the registry, the Git adapter, the lifetime lock, the
 * model-facing tools and the browser API served to the plugin's own panel.
 *
 * The plugin deliberately imports nothing from the Harness packages: a
 * workspace-authored bundle is linked into the profile and cannot resolve the
 * installation's bare specifiers, so it depends only on Node built-ins and uses
 * the runtime through `ctx`.
 */

import { Registry } from './lib/registry.js';
import { createManager, metadataDirectory } from './lib/service.js';
import { registerTools } from './lib/tools.js';
import { installHttpRoutes } from './lib/routes.js';
import { dshHome } from './lib/paths.js';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';

/** Cordis plugin name. */
export const name = 'worktree-manager';

/** Services that must exist before the plugin can do useful work. */
export const inject = ['tools', 'agents', 'workingDirectory', 'subprocess', 'sandbox', 'sandboxPolicy'];

const MANAGER_DATA = 'worktree-manager';

/** Defaults applied over the row's config so a partial patch stays valid. */
const DEFAULTS = {
  rootDir: '{home}/worktrees',
  creationMode: 'detached',
  defaultRevision: 'HEAD',
  includeLocalChanges: false,
  includeUntracked: false,
  worktreeInclude: true,
  autoCleanup: false,
  maxRetained: 15,
  maxConcurrent: 3,
  multiAgent: true,
  handoffConfirm: true,
  destructiveProtection: true,
  branchPrefix: 'wt/',
  uiLocale: 'auto',
  gitCommand: 'git',
  nodeCommand: 'node',
  timeoutMs: 120000,
  graceMs: 3000,
  maxOutputBytes: 1048576,
};

/** Fields the panel may change, with their accepted shape. */
const EDITABLE = {
  rootDir: 'string',
  creationMode: 'mode',
  defaultRevision: 'string',
  includeLocalChanges: 'boolean',
  includeUntracked: 'boolean',
  worktreeInclude: 'boolean',
  autoCleanup: 'boolean',
  maxRetained: 'count',
  maxConcurrent: 'count',
  multiAgent: 'boolean',
  handoffConfirm: 'boolean',
  destructiveProtection: 'boolean',
  branchPrefix: 'string',
  uiLocale: 'locale',
};

/** Coerce and range-check one configuration value. */
function normalizeConfig(raw) {
  const source = typeof raw === 'object' && raw !== null ? raw : {};
  const value = { ...DEFAULTS, ...source };
  value.rootDir = typeof value.rootDir === 'string' && value.rootDir.trim().length > 0 ? value.rootDir.trim() : DEFAULTS.rootDir;
  value.creationMode = value.creationMode === 'branch' ? 'branch' : 'detached';
  value.defaultRevision = typeof value.defaultRevision === 'string' && value.defaultRevision.trim().length > 0 ? value.defaultRevision.trim() : 'HEAD';
  value.branchPrefix = typeof value.branchPrefix === 'string' ? value.branchPrefix : DEFAULTS.branchPrefix;
  value.uiLocale = value.uiLocale === 'zh' || value.uiLocale === 'en' ? value.uiLocale : 'auto';
  for (const key of ['includeLocalChanges', 'includeUntracked', 'worktreeInclude', 'autoCleanup', 'multiAgent', 'handoffConfirm', 'destructiveProtection']) {
    value[key] = value[key] === true;
  }
  // Compatibility key only: unattended physical removal is not available.
  value.autoCleanup = false;
  value.maxRetained = clampCount(value.maxRetained, 1, 500, DEFAULTS.maxRetained);
  value.maxConcurrent = clampCount(value.maxConcurrent, 1, 32, DEFAULTS.maxConcurrent);
  value.timeoutMs = clampCount(value.timeoutMs, 1000, 600000, DEFAULTS.timeoutMs);
  value.graceMs = clampCount(value.graceMs, 100, 60000, DEFAULTS.graceMs);
  value.maxOutputBytes = clampCount(value.maxOutputBytes, 4096, 8388608, DEFAULTS.maxOutputBytes);
  value.gitCommand = typeof value.gitCommand === 'string' && value.gitCommand.trim().length > 0 ? value.gitCommand.trim() : 'git';
  value.nodeCommand = typeof value.nodeCommand === 'string' && value.nodeCommand.trim().length > 0 ? value.nodeCommand.trim() : 'node';
  if (value.rootDir.includes('\0')) value.rootDir = DEFAULTS.rootDir;
  return value;
}

function clampCount(candidate, min, max, fallback) {
  const number = Number(candidate);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
}

/** Build the candidate config from one panel submission. */
function editableSubset(input) {
  const next = {};
  for (const [key, kind] of Object.entries(EDITABLE)) {
    if (!(key in input)) continue;
    const value = input[key];
    if (kind === 'boolean') next[key] = value === true;
    else if (kind === 'count') {
      const number = Number(value);
      if (Number.isFinite(number)) next[key] = number;
    } else if (kind === 'mode') {
      if (value === 'detached' || value === 'branch') next[key] = value;
    } else if (kind === 'locale') {
      if (value === 'auto' || value === 'zh' || value === 'en') next[key] = value;
    } else if (typeof value === 'string') next[key] = value;
  }
  return next;
}

/**
 * Activate the Worktree Manager.
 * @param ctx - Host context with the injected services.
 * @param config - the Loader row's configuration.
 */
export function apply(ctx, config) {
  const resolved = normalizeConfig(config);
  const registry = new Registry(path.join(metadataDirectory(), 'registry.json'));
  const lifetime = new AbortController();
  const manager = createManager(ctx, resolved, { registry, lifetime, locks: new Map() });

  const editor = ctx.get('configEditor');
  const entry = ctx.fiber?.entry;
  const writable = editor !== undefined && entry !== undefined;

  /** Persist a configuration change through the profile's config editor. */
  const updateConfig = async (input) => {
    if (!writable) throw new Error('configuration cannot be saved in this profile');
    const candidate = editableSubset(input);
    if (Object.keys(candidate).length === 0) throw new Error('no editable field was supplied');
    const normalized = normalizeConfig({ ...resolved, ...candidate });
    await editor.edit(entry, (current) => ({ ...current, ...pickEditable(normalized) }));
    return normalized;
  };

  let serviceState={state:'Initializing'};
  const controller = { config: resolved, writable, updateConfig, noteClientActivity, getServiceState:()=>serviceState, noteHttpState };

  // A tiny breadcrumb written by the browser half's own requests, so an operator
  // can tell whether the panel is actually loaded in a page without devtools.
  const activityFile = path.join(metadataDirectory(), 'client-activity.json');
  const diagnosticsFile = path.join(metadataDirectory(), 'diagnostics.json');
  let clientHits = 0;
  let lastSource = null;
  let lastLocale = null;
  let lastLocaleRaw = null;
  let lastWrite = 0;
  function noteClientActivity(source, locale, localeRaw) {
    clientHits += 1;
    if (typeof source === 'string' && source.length > 0) lastSource = source;
    if (typeof locale === 'string' && locale.length > 0) lastLocale = locale;
    if (typeof localeRaw === 'string' && localeRaw.length > 0) lastLocaleRaw = localeRaw.slice(0, 400);
    const now = Date.now();
    if (now - lastWrite < 5000) return;
    lastWrite = now;
    writeFile(activityFile, JSON.stringify({
      hits: clientHits,
      source: lastSource,
      locale: lastLocale,
      localeRaw: lastLocaleRaw,
      at: new Date(now).toISOString(),
    }), 'utf8').catch(() => undefined);
  }

  // Activation facts that are otherwise invisible without devtools.
  let sandboxFacts = null;
  try {
    const policy = ctx.sandboxPolicy.resolve({});
    sandboxFacts = {
      mode: policy?.mode ?? null,
      workspaceRoot: policy?.workspaceRoot ?? null,
      additionalWritableRoots: policy?.additionalWritableRoots ?? [],
    };
  } catch (error) {
    sandboxFacts = { error: String(error?.message ?? error) };
  }
  const diagnosticFacts={
    at: new Date().toISOString(),
    configWritable: writable,
    hasFiberEntry: entry !== undefined,
    hasConfigEditor: editor !== undefined,
    rootDir: resolved.rootDir,
    creationMode: resolved.creationMode,
    uiLocale: resolved.uiLocale,
    dshHome: dshHome(),
    processCwd: process.cwd(),
    sandbox: sandboxFacts,
  };
  let previousHttpState='',diagnosticWrite=Promise.resolve();
  function noteHttpState(http){
    const key=JSON.stringify(http);
    if(key===previousHttpState)return;
    previousHttpState=key;
    const body=JSON.stringify({...diagnosticFacts,at:new Date().toISOString(),hasWebServer:ctx.get('webServer')!==undefined,hasConnection:ctx.get('connection')!==undefined,http},null,2);
    diagnosticWrite=diagnosticWrite.then(()=>writeFile(diagnosticsFile,body,'utf8')).catch(error=>console.error('[worktree-manager] diagnostic write failed:',error.message));
  }
  noteHttpState(serviceState);

  ctx.effect(() => () => {
    lifetime.abort(new Error('worktree manager disposed'));
  }, 'worktree-manager: lifetime');

  const disposeTools = registerTools(ctx, manager);
  ctx.effect(() => disposeTools, 'worktree-manager: tools');

  installHttpRoutes(ctx,manager,controller);

  registry.load()
    .then(() => {serviceState={state:'Ready'};return manager.reconcile();})
    .then((outcome) => writeFile(path.join(metadataDirectory(), 'reconcile.json'), JSON.stringify({ at: new Date().toISOString(), ...outcome }, null, 2), 'utf8').catch(() => undefined))
    .catch((error) => {
      if(serviceState.state==='Initializing'){serviceState={state:'Failed',error:String(error?.message??error)};noteHttpState(serviceState);}
      console.error(`[worktree-manager] startup reconciliation failed: ${String(error?.message ?? error)}`);
      writeFile(path.join(metadataDirectory(), 'reconcile.json'), JSON.stringify({ at: new Date().toISOString(), error: String(error?.message ?? error) }, null, 2), 'utf8').catch(() => undefined);
    });

  // Expose a stable handle for other plugins without claiming a global Service name
  // that the Harness already owns.
  try {
    ctx.provide(MANAGER_DATA, manager);
  } catch {
    /* an embedding that forbids provide still works through the tools and routes */
  }
}

/** Copy only the panel-editable keys of a normalized configuration. */
function pickEditable(normalized) {
  const picked = {};
  for (const key of Object.keys(EDITABLE)) picked[key] = normalized[key];
  return picked;
}
