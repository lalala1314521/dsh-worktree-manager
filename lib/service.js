/**
 * Worktree lifecycle: creation, inspection, handoff, protection and cleanup.
 *
 * Design rules enforced here:
 * - creation is `git worktree add --detach` unless the user explicitly asks for
 *   a branch, so no branch is ever invented for a temporary workspace;
 * - the registry is metadata only; every reported state is reconciled against
 *   `git worktree list`, `git status` and the filesystem before it is shown;
 * - nothing destructive runs without a verified recovery point;
 * - all Git invocations are argv arrays under the caller's sandbox policy.
 */

import { copyFile, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { git, gitLine, runCommand, runNode } from './git.js';
import { PREPARE_DIRECTORY, APPLY_FILE_OPS, REMOVE_DIRECTORY } from './child-programs.js';
import { dshHome, expandRootTemplate, isInside, looksSecret, matchesAny, newWorktreeId, repositoryId, slug } from './paths.js';
import { canonicalPath, readIdentity, sameIdentity } from './identity.js';
import { withMutex } from './locks.js';
import { AuditLog } from './audit.js';

/** Conservative upper bound for all raw file bytes in one snapshot. */
const SNAPSHOT_MAX_BYTES = 64 * 1024 * 1024;
/** Upper bound for one previewed file. */
const PREVIEW_MAX_BYTES = 200 * 1024;

/** One background check includes several confined Git subprocesses. */
const PANEL_GIT_TIMEOUT_MS = 60000;

/**
 * Build the manager over one plugin lifetime.
 * @param ctx - Host context carrying workingDirectory, agents, subprocess, sandbox and sandboxPolicy.
 * @param config - normalized plugin configuration.
 * @param state - `{ registry, lifetime, locks }`.
 * @returns the manager surface used by tools and HTTP routes.
 */
export function createManager(ctx, config, state) {
  const { registry, lifetime, locks } = state;
  const auditLog = new AuditLog(path.join(metadataDirectory(),'git-audit.jsonl'),{maxBytes:config.auditMaxBytes,maxArchives:config.auditMaxArchives});
  const inspectionCache = new Map();
  const worktreeListCache = new Map();
  let panelRefresh;
  let panelRequestedAt = 0;

  // ---------------------------------------------------------------- runtime

  /** Resolve the live Agent for one Session id, when it exists. */
  function agentOf(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined;
    try {
      return ctx.agents.get(sessionId);
    } catch {
      return undefined;
    }
  }

  /** Caller resolution errors must not turn into an unconfined Host runtime. */
  function policyFor(sessionId) {
    const agent = agentOf(sessionId);
    if (sessionId && agent === undefined) throw new Error('the calling Session is not live');
    const policy = ctx.sandboxPolicy.resolve(agent ? { session: agent.session } : {});
    if (!policy?.mode) throw new Error('Session sandbox policy could not be resolved');
    return policy;
  }

  /** One command runtime: context, configuration and file policy. */
  function runtimeFor(sessionId) {
    return { ctx, config, policy: policyFor(sessionId) };
  }

  /** Host-side maintenance never borrows a caller's sandbox policy. */
  function hostRuntime() {
    return { ctx, config, policy: undefined };
  }

  /** A UI-managed allocation prepares an independent Session; it grants the
   * source Session no new filesystem permissions and never binds it. */
  function creationRuntime(params) {
    if(params.independentSession!==true)return runtimeFor(params.sessionId);
    if(params.enter!==false||params.bind!==false)throw new Error('independent creation must not enter or bind the source Session');
    if(params.sessionId&&!agentOf(params.sessionId))throw new Error('source Session is not live');
    if(params.sessionId&&policyFor(params.sessionId)?.mode==='read-only')throw new Error('read-only Session cannot allocate a writable workspace');
    return hostRuntime();
  }

  /** Host lifecycle maintenance grants no filesystem capability to the Agent. */
  function maintenanceRuntime(entry,options,action) {
    if(options.sessionId){assertCallerOwns(options.sessionId,entry,action);if(policyFor(options.sessionId)?.mode==='read-only')throw new Error('read-only Session cannot perform managed writes');}
    return hostRuntime();
  }

  /** Serialize Git-mutating work per repository so two creates cannot race. */
  async function withRepositoryLock(key, operation, signal) {
    if (path.isAbsolute(key)) {
      const common = await gitLine(hostRuntime(), key, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
      key = 'common:' + await canonicalPath(common);
    }
    return withMutex('manager:' + key, operation, signal);
  }

  async function withWorktreeLock(id, operation, signal) {
    await registry.refresh();
    const entry = requireEntry(id);
    const physical = entry.gitIdentity?.worktreePath ?? await canonicalPath(entry.worktreePath).catch(() => path.resolve(entry.worktreePath));
    return withRepositoryLock(`worktree:${physical}`, async () => {
      signal?.throwIfAborted(); await registry.refresh(); const current=requireEntry(id);
      if(current.lifecycle==='creating')throw new Error('worktree creation is incomplete; recovery required');
      return operation(current);
    }, signal);
  }

  async function ensureIdentity(entry, runtime = hostRuntime(), signal) {
    let actual;
    try {
      actual = await readIdentity(runtime, entry, signal);
      if (entry.gitIdentity && !sameIdentity(entry.gitIdentity, actual)) throw new Error('recorded Git identity no longer matches the checkout');
    } catch (error) {
      if(signal?.aborted)throw signal.reason??error;
      if (error.code === 'ABORT_ERR') throw error;
      await registry.patch(entry.id, { identityState: 'repair-required', identityError: error.message, lifecycle: 'repair-required' });
      inspectionCache.delete(entry.id);
      throw new Error(`Git identity mismatch for ${entry.id}: ${error.message}; repair required`, { cause: error });
    }
    if (!entry.gitIdentity || entry.identityState !== 'verified') {
      await registry.patch(entry.id, { gitIdentity: actual, identityState: 'verified', identityError: null,
        ...(entry.lifecycle === 'repair-required' ? { lifecycle: 'ready' } : {}) });
    }
    if (entry.adopted && !entry.idMigration) {
      const canonicalId = 'adopted-' + createHash('sha256').update(actual.commonDirectory+'\0'+actual.worktreePath).digest('hex').slice(0,24);
      await registry.patch(entry.id,{idMigration:{strategy:'preserve-existing-id',legacyId:entry.id,canonicalId},legacyIds:[entry.id]});
    }
    return actual;
  }

  /** One transactional owner writer. No implicit reassignment or auto-unbind. */
  async function claimBinding(entry, sessionId, details = {}) {
    if (!sessionId) throw new Error('binding needs a Session id');
    return withRepositoryLock('session-bindings', () => registry.mutate((data) => {
      const current = data.get(entry.id);
      if (current.boundSessionId && current.boundSessionId !== sessionId) throw new Error('worktree already has another Session owner; an explicitly authorized ownership transfer is required');
      const other = data.find((item) => item.id !== entry.id && item.boundSessionId === sessionId);
      if (other) throw new Error(`Session already owns ${other.id}; opening does not transfer ownership`);
      const updated = { ...current, ...details, boundSessionId: sessionId };
      data.entries.set(entry.id, updated);
      inspectionCache.delete(entry.id);
      return updated;
    }));
  }

  async function validateBinding(entry, sessionId, strict = false, requireWritable = true) {
    const agent = agentOf(sessionId);
    if (!agent) throw new Error('a live Session is required for binding');
    if (entry.boundSessionId && entry.boundSessionId !== sessionId) throw new Error('worktree already has another Session owner');
    const policy = policyFor(sessionId);
    const physical = await canonicalPath(entry.worktreePath);
    const headerCwd = agent.session.header.cwd;
    const header = typeof headerCwd === 'string' && path.isAbsolute(headerCwd) ? await canonicalPath(headerCwd).catch(() => null) : null;
    const boundary = typeof policy.workspaceRoot === 'string' && path.isAbsolute(policy.workspaceRoot) ? await canonicalPath(policy.workspaceRoot).catch(() => null) : null;
    if (strict) {
      if (header !== physical) throw new Error(`Session ${sessionId} was created with cwd ${String(agent.session.header.cwd)}, not this checkout`);
      const acceptedMode = policy.mode === 'workspace-write' || (!requireWritable && policy.mode === 'read-only');
      if (!acceptedMode) throw new Error(`Session sandbox mode is ${policy.mode}. Select Workspace edit (workspace-write) in the original Worktree Session, then retry.`);
      if (boundary !== physical) throw new Error('strict isolation requires the sandbox boundary to be the checkout itself in workspace-write mode');
      for (const extra of policy.additionalWritableRoots ?? []) if (!isInside(physical, await canonicalPath(extra))) throw new Error('strict binding cannot include broader writable roots');
    } else if (requireWritable) {
      const additionalWritableRoots = await Promise.all((policy.additionalWritableRoots ?? []).map(canonicalPath));
      assertSessionCanWrite({ ...policy, workspaceRoot: boundary, additionalWritableRoots }, physical, 'binding');
    }
    return { agent, policy, physical, header, boundary };
  }

  /** Bundle a lifetime signal with a caller signal. */
  function signalFor(signal) {
    if (signal === undefined) return lifetime.signal;
    if (typeof AbortSignal.any === 'function') return AbortSignal.any([lifetime.signal, signal]);
    return lifetime.signal.aborted ? lifetime.signal : signal;
  }

  /**
   * A confined command may only create files inside the Session workspace or a
   * declared additional writable root. Resolve that verdict once so the panel
   * and the create path tell the same story.
   */
  function rootWritable(policy, root) {
    if (policy === undefined || policy === null) return { writable: true, reason: null };
    if (policy.mode === 'danger-full-access') return { writable: true, reason: null };
    if (policy.mode === 'read-only') return { writable: false, reason: 'the Session is in read-only mode' };
    const allowed = [policy.workspaceRoot, ...(policy.additionalWritableRoots ?? [])]
      .filter((entry) => typeof entry === 'string' && entry.length > 0);
    if (allowed.some((entry) => isInside(entry, root))) return { writable: true, reason: null };
    return { writable: false, reason: `outside the sandbox-writable roots (${allowed.length === 0 ? 'none declared' : allowed.join(', ')})` };
  }

  /**
   * Whether a Session's confined tools may write one target path.
   *
   * `ctx.sandboxPolicy.resolve()` stamps the sandbox boundary from
   * `session.header.cwd` — the directory the Session was **created** with.
   * `ctx.workingDirectory.set()` only records a `working-directory/change`
   * event ("without changing existing processes or permissions"), so it never
   * moves that boundary. Switching a Session into a checkout outside its
   * original directory therefore produces a workspace the agent cannot edit,
   * and this plugin refuses instead of pretending the switch worked.
   */
  function canWrite(policy, target) {
    if (policy === undefined || policy === null) return true;
    if (policy.mode === 'danger-full-access') return true;
    if (policy.mode === 'read-only') return false;
    const allowed = [policy.workspaceRoot, ...(policy.additionalWritableRoots ?? [])]
      .filter((root) => typeof root === 'string' && root.length > 0);
    return allowed.some((root) => isInside(root, target));
  }

  /** Refuse an operation that would hand the agent a directory it cannot use. */
  function assertSessionCanWrite(policy, target, action) {
    if (canWrite(policy, target)) return;
    throw new Error(
      `${action}: ${target} is outside this Session's sandbox boundary (${policy.workspaceRoot}). `
      + 'The working-directory service records a directory change but does not move the sandbox boundary, '
      + 'which is fixed at the directory the Session was created with — the agent could not edit files or run Git there. '
      + 'Open a Session rooted at the checkout, or keep the worktree pool inside the repository.',
    );
  }

  /** Fail before allocating anything when the pool cannot be written. */
  function assertPoolWritable(policy, poolRoot) {    const verdict = rootWritable(policy, poolRoot);
    if (verdict.writable) return;
    throw new Error(
      `the worktree root ${poolRoot} is ${verdict.reason}. `
      + 'Choose a root inside the session workspace (for example {repo}/.worktrees) in the panel Settings, '
      + 'add the directory to the sandbox-policy row\'s additionalWritableRoots on a host whose sandbox supports it, '
      + 'or run the Session with full access. On Windows the ACL sandbox cannot grant additional roots at all.',
    );
  }

  /** The configured pool for one repository, with its sandbox verdict. */
  function checkRoot(options = {}) {
    const repositoryRoot = options.repositoryRoot;
    if (typeof repositoryRoot !== 'string' || repositoryRoot.length === 0) return null;
    const poolRoot = expandRootTemplate(config.rootDir, {
      repoRoot: repositoryRoot,
      workspaceRoot: typeof ctx.workingDirectory.defaultDirectory === 'string' ? ctx.workingDirectory.defaultDirectory : undefined,
    });
    const verdict = rootWritable(runtimeFor(options.sessionId).policy, poolRoot);
    return { root: poolRoot, writable: verdict.writable, reason: verdict.reason };
  }

  // ------------------------------------------------------------- repository

  /** The Session's effective directory. */
  async function directoryOf(sessionId, signal) {
    const agent = agentOf(sessionId);
    if (agent === undefined) return undefined;
    return ctx.workingDirectory.ensure(agent, signal);
  }

  /** Resolve the enclosing Git work tree of one directory. */
  async function repositoryOf(runtime, directory, signal) {
    const current = path.resolve(await gitLine(runtime, directory, ['rev-parse', '--show-toplevel'], { signal }));
    // Inside a linked worktree `--show-toplevel` names that worktree. The Local
    // checkout is the repository's first registered worktree, so resolve there:
    // that keeps one pool per repository and makes handoff target the right tree.
    const registered = await rawWorktreeList(runtime, directory, signal);
    const main = registered[0]?.path;
    return main === undefined ? current : path.resolve(main);
  }

  /** `git worktree list --porcelain` executed in one directory, uncached. */
  async function rawWorktreeList(runtime, directory, signal) {
    const result = await git(runtime, directory, ['worktree', 'list', '--porcelain', '-z'], { signal });
    return parseWorktreeList(result.stdout);
  }

  /** Reject anything that is not the top of a Git checkout. */
  async function assertCheckout(runtime, directory, signal) {
    if (await lstat(directory).then(() => true, () => false) === false) {
      throw new Error(`directory does not exist: ${directory}`);
    }
    return repositoryOf(runtime, directory, signal);
  }

  /** Recorded worktrees of one repository, cached briefly. */
  async function worktreeList(runtime, repositoryRoot, signal) {
    const cached = worktreeListCache.get(repositoryRoot);
    if (cached !== undefined && Date.now() - cached.at < 2000) return cached.value;
    const value = await rawWorktreeList(runtime, repositoryRoot, signal);
    worktreeListCache.set(repositoryRoot, { at: Date.now(), value });
    return value;
  }

  /** The worktree already holding a branch, if any. */
  async function branchOccupant(runtime, repositoryRoot, branch, signal) {
    const list = await worktreeList(runtime, repositoryRoot, signal);
    const found = list.find((item) => item.branch === branch);
    return found === undefined ? undefined : found.path;
  }

  // --------------------------------------------------------------- creation

  /**
   * Create one managed checkout.
   * @param params - sessionId or repositoryRoot, revision, mode, name, inheritance flags.
   * @returns the created registry entry.
   */
  /** Recent creation results keyed by request id, so a retried request is idempotent. */
  /** Durable request keys are recorded on the checkout before Git allocation. */
  async function create(params = {}) {
    const signal = signalFor(params.signal); signal.throwIfAborted(); await registry.refresh();
    const runtime = creationRuntime(params);
    const start = params.repositoryRoot ?? await directoryOf(params.sessionId, signal);
    if (!start) throw new Error('creation needs a repository');
    const repositoryRoot = await repositoryOf(runtime, start, signal);
    const common = await canonicalPath(await gitLine(runtime, repositoryRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { signal }));
    const request = params.requestId ?? (params.new === true && !params.sessionId ? randomBytes(16).toString('hex') : 'primary');
    const key = createHash('sha256').update(JSON.stringify([params.sessionId ?? 'ui', common, request])).digest('hex');
    return withRepositoryLock('create:' + key, async () => {
      signal.throwIfAborted(); await registry.refresh();
      const old = registry.find(entry => entry.creationKey === key);
      if (old) {
        if(params.new===true&&!params.requestId&&old.boundSessionId===params.sessionId)throw new Error('Session already owns a worktree; explicit new tasks require a separate Session');
        const live = await inspect(old, {force:true, sessionId:params.sessionId});
        if (live.worktreeValid && !old.archived && ['ready','running','paused','completed'].includes(old.lifecycle)) return {ok:true,reused:true,worktree:live,steps:[]};
        if (old.partial?.cleaned === true && !live.exists) await registry.patch(old.id,{creationKey:null});
        else throw new Error('creation request already has recovery state: ' + old.id + '; restore/repair it instead of allocating a duplicate');
      }
      if (params.new !== true && params.sessionId) {
        const previous = registry.find(entry => entry.createdBySessionId === params.sessionId && entry.repositoryRoot === repositoryRoot && !entry.archived);
        if (previous) { const live = await inspect(previous,{force:true,sessionId:params.sessionId}); if(live.worktreeValid && ['ready','running','paused','completed'].includes(previous.lifecycle)) return {ok:true,reused:true,worktree:live,steps:[]}; }
      }
      return createOnce({...params,repositoryRoot,creationKey:key,commonDirectory:common});
    }, signal);
  }

  /** Create one managed checkout. */
  async function createOnce(params = {}) {
    const signal = signalFor(params.signal);
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : null;
    const runtime = creationRuntime(params);
    const steps = [];
    const note = (step, detail = {}) => steps.push({ step, at: new Date().toISOString(), ...detail });

    const mode = params.mode ?? config.creationMode;
    if (mode !== 'detached' && mode !== 'branch') throw new Error(`unknown creation mode: ${mode}`);
    const revision = String(params.revision ?? config.defaultRevision ?? 'HEAD').trim() || 'HEAD';

    let startDirectory = params.repositoryRoot;
    if (startDirectory === undefined || startDirectory === null) {
      startDirectory = await directoryOf(sessionId, signal);
      if (startDirectory === undefined) throw new Error('creating a worktree needs a live Session or an explicit repository root');
    }
    const repositoryRoot = await assertCheckout(runtime, startDirectory, signal);
    note('repository', { repositoryRoot });

    // One Session keeps one primary workspace: only an explicit new-workspace
    // request creates a second directory for the same repository.
    if (params.new !== true && sessionId !== null) {
      const existing = registry.list().find((entry) => entry.boundSessionId === sessionId
        && entry.archived !== true
        && typeof entry.repositoryRoot === 'string'
        && samePath(entry.repositoryRoot, repositoryRoot));
      if (existing !== undefined) {
        const live = await inspect(existing, { force: true, sessionId });
        if (live.exists === true && live.worktreeValid === true) {
          note('reused', { id: existing.id });
          return { ok: true, reused: true, worktree: live, steps };
        }
      }
    }

    const baseCommit = await gitLine(runtime, repositoryRoot, ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`], { signal });
    note('base', { baseCommit, revision });

    const sourceHead = await gitLine(runtime, repositoryRoot, ['rev-parse', 'HEAD'], { signal });

    const includeLocalChanges = params.includeLocalChanges ?? config.includeLocalChanges;
    const includeUntracked = params.includeUntracked ?? config.includeUntracked;
    // Entering a workspace binds it; creating one without entering does not
    // steal the Session's primary binding unless the caller asks explicitly.
    const enter = params.enter !== false;
    const bind = params.bind === undefined ? enter : params.bind !== false;
    if (bind && sessionId !== null && registry.find((item) => item.boundSessionId === sessionId)) {
      throw new Error('Session already owns a worktree; restore/open it, or create with enter:false and bind a separate Session');
    }
    if (includeLocalChanges && baseCommit !== sourceHead) {
      throw new Error('inheriting local changes requires starting from the source HEAD, because the changes are recorded against it');
    }

    const displayName = (typeof params.name === 'string' && params.name.trim().length > 0
      ? params.name.trim()
      : `${slug(path.basename(repositoryRoot), 'repo')}-${new Date().toISOString().slice(5, 16).replace(/[-:T]/g, '')}`);
    const id = newWorktreeId(displayName);
    const repoId = repositoryId(repositoryRoot, params.commonDirectory);
    const poolRoot = expandRootTemplate(config.rootDir, {
      repoRoot: repositoryRoot,
      workspaceRoot: typeof ctx.workingDirectory.defaultDirectory === 'string' ? ctx.workingDirectory.defaultDirectory : undefined,
    });
    const worktreePath = path.join(poolRoot, repoId, id);
    if (!isInside(poolRoot, worktreePath)) throw new Error('allocated worktree path escapes the configured root');
    assertPoolWritable(runtime.policy, poolRoot);

    let branch = null;
    if (mode === 'branch') {
      branch = String(params.branch ?? `${config.branchPrefix}${slug(displayName, 'worktree')}`).trim();
      // `check-ref-format` answers "invalid" with exit code 1 and no output, so it
      // must be an expected outcome here rather than a command failure.
      const validRef = await git(runtime, repositoryRoot, ['check-ref-format', `refs/heads/${branch}`], { signal, allowedExitCodes: [0, 1] });
      if (validRef.exitCode !== 0) throw new Error(`invalid branch name: ${JSON.stringify(branch)} (git check-ref-format rejected it)`);
      const occupied = await branchOccupant(runtime, repositoryRoot, branch, signal);
      if (occupied !== undefined) throw new Error(`branch ${branch} is already checked out at ${occupied}`);
      const exists = await git(runtime, repositoryRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { signal, allowedExitCodes: [0, 1] });
      if (exists.exitCode === 0) throw new Error(`branch already exists: ${branch}`);
    }

    if (await lstat(worktreePath).then(() => true, () => false)) throw new Error(`worktree path already exists: ${worktreePath}`);

    const entry = {
      id,
      repositoryId: repoId,
      repositoryRoot,
      poolRoot,
      worktreePath,
      displayName,
      baseCommit,
      baseRevision: revision,
      creationKey: params.creationKey,
      allocationKey: params.allocationKey ?? null,
      branch,
      headMode: mode,
      lifecycle: 'creating',
      pinned: false,
      archived: false,
      boundSessionId: null,
      bindingMode: 'unbound',
      createdBySessionId: sessionId,
      agentTask: typeof params.agentTask === 'string' ? params.agentTask : null,
      createdAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
      snapshotId: null,
      lastHandoff: null,
      partial: null,
    };
    signal.throwIfAborted();
    await registry.put(entry);
    note('registered', { id });

    /** True once Git registered the checkout; before that the directory is ours to remove. */
    let checkoutRegistered = false;

    try {
      const prepared = await runNode(runtime, repositoryRoot, PREPARE_DIRECTORY, [poolRoot, worktreePath], { signal });
      const report = parseChildReport(prepared.stdout);
      if (report.ok !== true) throw new Error(`could not allocate ${worktreePath}: ${report.error ?? 'unknown error'}`);
      note('directory', { worktreePath });

      const added = await withRepositoryLock(repositoryRoot, () => (mode === 'detached'
        ? git(runtime, repositoryRoot, ['worktree', 'add', '--detach', '--', worktreePath, baseCommit], { signal })
        : git(runtime, repositoryRoot, ['worktree', 'add', '-b', branch, '--', worktreePath, baseCommit], { signal })));
      note('worktree-add', { stdout: added.stdout.trim() });
      checkoutRegistered = true;

      const head = await gitLine(runtime, worktreePath, ['rev-parse', 'HEAD'], { signal });
      if (head !== baseCommit) throw new Error(`new worktree is at ${head}, expected ${baseCommit}`);

      const symbolic = await git(runtime, worktreePath, ['symbolic-ref', '-q', '--short', 'HEAD'], { signal, allowedExitCodes: [0, 1] });
      const detached = symbolic.exitCode !== 0;
      if (mode === 'detached' && !detached) throw new Error('detached creation left the worktree on a branch');
      if (mode === 'branch' && detached) throw new Error('branch creation left the worktree detached');
      note('head', { head, detached });

      const inheritance = includeLocalChanges
        ? await inheritLocalChanges(runtime, { source: repositoryRoot, target: worktreePath, includeUntracked, includeSecrets: params.includeSecrets === true, signal })
        : { applied: false, staged: false, files: [], skipped: [], blocked: [] };
      if (includeLocalChanges) note('inherit', inheritance);

      const includeReport = config.worktreeInclude
        ? await applyWorktreeInclude(runtime, { repositoryRoot, worktreePath, includeSecrets: params.includeSecrets === true, signal })
        : { copied: [], blocked: [] };
      note('worktreeinclude', includeReport);

      const finalEntry = {
        ...entry,
        gitIdentity: await readIdentity(runtime, entry, signal),
        identityState: 'verified',
        branch: detached ? null : branch,
        headMode: detached ? 'detached' : 'branch',
        lifecycle: 'ready',
        lastActivityAt: new Date().toISOString(),
        inheritance: {
          localChanges: includeLocalChanges,
          untracked: includeUntracked,
          files: inheritance.files ?? [],
          skipped: inheritance.skipped ?? [],
          blocked: inheritance.blocked ?? [],
          worktreeInclude: includeReport.copied ?? [],
          worktreeIncludeBlocked: includeReport.blocked ?? [],
        },
      };
      await registry.patch(id, finalEntry);
      worktreeListCache.clear();
      inspectionCache.delete(id);
      note('ready');

      if (bind && sessionId !== null) {
        await withWorktreeLock(id, async (current) => {
          await validateBinding(current, sessionId);
          await claimBinding(current, sessionId, { bindingMode: 'legacy-shared' });
        });
      }
      let entered = false;
      let enterBlocked = null;
      if (enter && sessionId !== null) {
        const agent = agentOf(sessionId);
        const policy = policyFor(sessionId);
        if (agent !== undefined && await canonicalPath(agent.session.header.cwd).catch(()=>null)===await canonicalPath(worktreePath) && canWrite(policy, worktreePath)) {
          await ctx.workingDirectory.set(agent, worktreePath, signal);
          entered = true;
          note('entered', { worktreePath });
        } else if (agent !== undefined) {
          enterBlocked = {
            boundary: policy?.workspaceRoot ?? null,
            target: worktreePath,
            reason: 'the checkout is outside the sandbox boundary this Session was created with',
          };
          note('enter-blocked', enterBlocked);
        }
      }
      return { ok: true, entered, enterBlocked, worktree: await inspect(registry.get(id) ?? finalEntry, { force: true }), steps };
    } catch (error) {
      const partial = { createdAt: new Date().toISOString(), error: String(error?.message ?? error), branchCreated: branch, cleaned: false };
      // A creation that failed before Git registered the checkout leaves the
      // directory this plugin allocated; give it back instead of leaving a stub
      // that later looks like a broken workspace.
      // A command can fail after Git registered a checkout, and an external
      // writer may have touched the allocated directory. Preserve ambiguous
      // state instead of force-removing it during rollback.
      if (!checkoutRegistered) partial.cleaned = !(await lstat(worktreePath).then(()=>true,()=>false));
      await registry.patch(id, { lifecycle: 'error', partial }).catch(() => undefined);
      inspectionCache.delete(id);
      worktreeListCache.clear();
      const failure = new Error(`${error.message} (completed steps: ${steps.map((step) => step.step).join(' -> ')})`, { cause: error });
      failure.steps = steps;
      failure.worktreeId = id;
      throw failure;
    }
  }

  // ------------------------------------------------------------- inspection

  /** Live, Git-derived view of one registry entry. */
  async function inspect(entry, options = {}) {
    const cached = inspectionCache.get(entry.id);
    if (cached !== undefined && options.force !== true && Date.now() - cached.at < 1500) {
      const stillExists = await stat(entry.worktreePath).then((info) => info.isDirectory(), () => false);
      if (stillExists === cached.value.exists) return cached.value;
    }
    const runtime = runtimeFor(options.sessionId);
    const signal = signalFor(options.signal);
    const view = {
      ...entry,
      exists: false,
      registered: false,
      worktreeValid: false,
      head: null,
      headShort: null,
      branch: entry.branch ?? null,
      detached: entry.headMode === 'detached',
      changed: 0,
      staged: 0,
      unstaged: 0,
      untracked: 0,
      conflicts: 0,
      aheadCommits: 0,
      files: [],
      error: entry.identityState === 'repair-required' ? entry.identityError : entry.recovery?.phase === 'RecoveryRequired' ? entry.recovery.error : null,
      sessionActive: false,
      sessionDirectory: null,
      location: 'unbound',
      missing: false,
    };
    try {
      if (entry.snapshotId && entry.snapshotState == null) {
        const previous = await latestSnapshot(entry);
        view.snapshotState = previous?.manifest?.truncated === true || previous?.manifest?.complete === false ? 'incomplete' : 'unverified';
      }
      view.exists = await stat(entry.worktreePath).then((info) => info.isDirectory(), () => false);
      if (!view.exists) {
        view.missing = true;
        view.lifecycle = entry.recovery&&entry.recovery.phase!=='Completed' || entry.deletion?.phase==='RecoveryRequired' ? 'recovery-required' : entry.archived ? 'archived' : entry.physicalRemovalVerified ? 'removed' : 'missing';
        inspectionCache.set(entry.id, { at: Date.now(), value: view });
        return view;
      }
      const status = await readStatus(runtime, entry.worktreePath, signal);
      // A directory that is not itself the top of a registered checkout is not a
      // usable workspace: `git` would otherwise silently answer for the parent
      // repository and report the main checkout's state as this workspace's.
      view.worktreeValid = status.toplevel !== null && samePath(status.toplevel, entry.worktreePath);
      if (!view.worktreeValid) {
        view.error = 'this directory is not a registered checkout of the repository; creation probably failed before Git finished';
        view.lifecycle = 'error';
        view.exists = true;
        view.files = [];
        view.sessionActive = agentOf(entry.boundSessionId) !== undefined;
        view.inUse = false;
        view.location = view.sessionActive ? 'local' : 'unbound';
        inspectionCache.set(entry.id, { at: Date.now(), value: view });
        return view;
      }
      view.head = status.head;
      view.headShort = status.head === null ? null : status.head.slice(0, 7);
      view.branch = status.branch;
      view.detached = status.detached;
      view.changed = status.files.length;
      view.staged = status.staged;
      view.unstaged = status.unstaged;
      view.untracked = status.untracked;
      view.conflicts = status.conflicts;
      view.files = status.files.slice(0, 200);
      const list = await worktreeList(runtime, entry.repositoryRoot, signal);
      view.registered = list.some((item) => samePath(item.path, entry.worktreePath));
      if (entry.baseCommit !== null && view.head !== null && view.head !== entry.baseCommit) {
        view.aheadCommits = Number(await gitLine(runtime, entry.worktreePath, ['rev-list', '--count', `${entry.baseCommit}..${view.head}`], { signal, allowedExitCodes: [0, 128] }).catch(() => '0')) || 0;
      }
      if (view.lifecycle === 'missing') view.lifecycle = entry.lifecycle;
      const boundAgent = agentOf(entry.boundSessionId);
      view.sessionActive = boundAgent !== undefined;
      if(entry.recovery&&entry.recovery.phase!=='Completed')view.lifecycle='recovery-required';
      else if(entry.archived)view.lifecycle='archived';
      else if(boundAgent?.status==='running')view.lifecycle='running';
      // A checkout is "in use" whenever any live Session's current directory is
      // inside it, whether or not that Session holds the explicit binding.
      view.inUse = false;
      for (const candidate of ctx.agents.list()) {
        let directory = null;
        try {
          directory = ctx.workingDirectory.get(candidate.session);
        } catch {
          directory = null;
        }
        if (typeof directory === 'string' && isInside(entry.worktreePath, directory)) {
          view.inUse = true;
          if (boundAgent === undefined || candidate.session.id === entry.boundSessionId) view.sessionDirectory = directory;
          break;
        }
      }
      view.location = view.inUse ? 'worktree' : boundAgent === undefined ? 'unbound' : 'local';
    } catch (error) {
      view.error = String(error?.message ?? error);
      if (view.lifecycle === 'creating') view.lifecycle = 'error';
    }
    inspectionCache.set(entry.id, { at: Date.now(), value: view });
    return view;
  }

  /** Every managed worktree, newest activity first. */
  async function summarize({ includeArchived = false, refreshGit = false } = {}) {
    await registry.refresh();
    const entries = registry.list()
      .filter(entry => includeArchived || !entry.archived)
      .sort((left, right) => String(right.lastActivityAt).localeCompare(String(left.lastActivityAt)));
    const cachedFor = entry => {
      const cached = inspectionCache.get(entry.id);
      return cached?.value.recordVersion === entry.recordVersion && cached?.value.worktreePath === entry.worktreePath ? cached : undefined;
    };
    const now = Date.now();
    if (refreshGit) panelRequestedAt = now;
    if (refreshGit && !panelRefresh) {
      const pending = entries.filter(entry => now - (cachedFor(entry)?.at ?? 0) >= 30000);
      let next = 0;
      const worker = async () => {
        while (next < pending.length && !lifetime.signal.aborted && Date.now() - panelRequestedAt < 20000) {
          const entry = pending[next++];
          await inspect(entry, { force: true, signal: AbortSignal.timeout(PANEL_GIT_TIMEOUT_MS) }).catch(error => {
            inspectionCache.set(entry.id, { at: Date.now(), value: { ...entry, error: String(error?.message ?? error) } });
          });
        }
      };
      if (pending.length) panelRefresh = Promise.all([worker(), worker()]).finally(() => { panelRefresh = undefined; });
    }
    return entries.map(entry => {
      const cached = cachedFor(entry);
      const agent = agentOf(entry.boundSessionId);
      const missing = cached?.value.missing ?? (entry.lifecycle === 'missing');
      const view = cached?.value;
      return {
        ...entry,
        ...view,
        missing,
        exists: view?.exists ?? (missing ? false : null),
        detached: view?.detached ?? entry.headMode === 'detached',
        headShort: view?.headShort ?? null,
        files: view?.files ?? [],
        gitPending: view === undefined || now - cached.at >= 30000 || Boolean(view.error),
        sessionActive: agent !== undefined,
        location: view?.location ?? 'unbound',
        error: view?.error ?? entry.identityError ?? null,
      };
    });
  }

  async function list(options = {}) {
    await registry.load();
    const entries = registry.list().filter((entry) => options.includeArchived === true || entry.archived !== true);
    const views = await Promise.all(entries.map((entry) => inspect(entry, options).catch((error) => ({
      ...entry,
      exists: false,
      lifecycle: 'error',
      error: String(error?.message ?? error),
      files: [],
      changed: 0,
      staged: 0,
      unstaged: 0,
      untracked: 0,
      conflicts: 0,
    }))));
    return views.sort((left, right) => String(right.lastActivityAt).localeCompare(String(left.lastActivityAt)));
  }

  /** One worktree with its full status. */
  async function status(id, options = {}) {
    const entry = requireEntry(id);
    return inspect(entry, { ...options, force: true });
  }

  /** Complete diff, or a bounded text preview for the panel. */
  async function diff(id, file, options = {}) {
    const entry = requireEntry(id);
    const runtime = runtimeFor(options.sessionId);
    const signal = signalFor(options.signal);
    const target = typeof file === 'string' && file.length > 0 ? ['--', file] : [];
    const settings = { signal, timeoutMs: 30000 };
    const args = options.preview ? ['--patch'] : ['--binary'];
    try {
      const result = await git(runtime, entry.worktreePath, ['diff', ...args, '--no-color', 'HEAD', ...target], settings);
      return { patch: result.stdout, file: file ?? null };
    } catch (error) {
      if (!options.preview || error.code !== 'OUTPUT_LIMIT') throw error;
      const result = await git(runtime, entry.worktreePath, ['diff', '--shortstat', '--no-color', 'HEAD', ...target], settings);
      return { patch: result.stdout, file: file ?? null, summaryOnly: true };
    }
  }

  /** Commit history of one worktree. */
  async function history(id, options = {}) {
    const entry = requireEntry(id);
    const runtime = runtimeFor(options.sessionId);
    const signal = signalFor(options.signal);
    const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 100);
    const format = '%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e';
    const result = await git(runtime, entry.worktreePath, ['log', `-n${limit}`, `--format=${format}`, '--no-color'], { signal, timeoutMs: 30000, allowedExitCodes: [0, 128] });
    return result.stdout.split('\x1e').map((row) => row.trim()).filter(Boolean).map((row) => {
      const [sha, short, author, date, subject] = row.split('\x1f');
      return { sha: sha ?? '', short: short ?? '', author: author ?? '', date: date ?? '', subject: subject ?? '' };
    });
  }

  // ----------------------------------------------------------- local inherit

  /** Capture the source checkout's uncommitted state as patches plus untracked paths. */
  async function captureLocalState(runtime, source, signal) {
    const combined = await git(runtime, source, ['diff', '--binary', '--no-color', 'HEAD'], { signal, timeoutMs: 60000 });
    const staged = await git(runtime, source, ['diff', '--binary', '--no-color', '--cached', 'HEAD'], { signal, timeoutMs: 60000 });
    const untracked = (await git(runtime, source, ['ls-files', '--others', '--exclude-standard', '-z'], { signal })).stdout.split('\0').filter(Boolean);
    return { combined: combined.stdout, staged: staged.stdout, untracked };
  }

  /** Copy the calling checkout's uncommitted work into a fresh managed checkout. */
  async function inheritLocalChanges(runtime, options) {
    const { source, target, includeUntracked, includeSecrets, signal } = options;
    const captured = await captureLocalState(runtime, source, signal);
    const files = [];
    if (captured.combined.trim().length > 0) {
      await applyPatchText(runtime, target, captured.combined, { signal });
      files.push(...patchPaths(captured.combined));
    }
    if (captured.staged.trim().length > 0) {
      await applyPatchText(runtime, target, captured.staged, { cached: true, signal });
    }
    const skipped = [];
    if (includeUntracked && captured.untracked.length > 0) {
      const accepted = [];
      for (const relative of captured.untracked) {
        if (!includeSecrets && looksSecret(relative)) {
          skipped.push({ path: relative, reason: 'secret-looking path needs explicit consent' });
          continue;
        }
        accepted.push(relative);
      }
      const report = await copyInto(runtime, {
        root: target,
        sourceRoot: source,
        files: accepted,
        signal,
      });
      files.push(...report.copied);
      skipped.push(...report.skipped);
      if (report.failed.length > 0) throw new Error(`could not copy untracked files: ${report.failed.map((item) => item.to).join(', ')}`);
    }
    return { applied: captured.combined.trim().length > 0, staged: captured.staged.trim().length > 0, files: unique(files), skipped, blocked: [] };
  }

  /** Copy the `.worktreeinclude` selection of ignored files into a checkout. */
  async function applyWorktreeInclude(runtime, options) {
    const { repositoryRoot, worktreePath, includeSecrets, signal } = options;
    const includeFile = path.join(repositoryRoot, '.worktreeinclude');
    const text = await readFile(includeFile, 'utf8').catch(() => undefined);
    if (text === undefined) return { copied: [], blocked: [] };
    const patterns = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0 && !line.startsWith('#'));
    if (patterns.length === 0) return { copied: [], blocked: [] };
    const ignored = (await git(runtime, repositoryRoot, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], { signal })).stdout.split('\0').filter(Boolean);
    const matched = ignored.filter((relative) => matchesAny(patterns, relative));
    const blocked = [];
    const accepted = [];
    for (const relative of matched) {
      if (!includeSecrets && looksSecret(relative)) {
        blocked.push({ path: relative, reason: 'secret-looking path needs explicit consent' });
        continue;
      }
      accepted.push(relative);
    }
    if (accepted.length === 0) return { copied: [], blocked };
    const report = await copyInto(runtime, { root: worktreePath, sourceRoot: repositoryRoot, files: accepted, signal });
    if (report.failed.length > 0) throw new Error(`could not copy included files: ${report.failed.map((item) => `${item.to}: ${item.error}`).join(', ')}`);
    return { copied: report.copied, blocked: [...blocked, ...report.skipped] };
  }

  // ----------------------------------------------------------------- copy in

  /** Copy files; only verified snapshot restore explicitly allows overwriting. */
  async function copyInto(runtime, options) {
    const { root, sourceRoot, files, signal } = options;
    if (files.length === 0) return { copied: [], skipped: [], failed: [] };
    const manifest = {
      mkdirs: [],
      ops: files.map((relative) => ({
        from: path.join(sourceRoot, relative),
        to: path.join(root, relative),
        overwrite: options.overwrite === true,
      })),
    };
    const manifestPath = path.join(root, `.worktree-manager-copy-${randomBytes(12).toString('hex')}.json`);
    if (!isInside(root, manifestPath)) throw new Error('manifest path escapes the checkout');
    await writeFile(manifestPath, JSON.stringify(manifest), { encoding: 'utf8', flag: 'wx' });
    try {
      const result = await runNode(runtime, root, APPLY_FILE_OPS, [root, manifestPath], { signal, allowedExitCodes: [0, 1] });
      const report = parseChildReport(result.stdout);
      return {
        copied: (report.copied ?? []).map((item) => path.relative(root, item.to).split(path.sep).join('/')),
        skipped: (report.skipped ?? []).map((item) => ({ path: path.relative(root, item.to).split(path.sep).join('/'), reason: item.reason })),
        failed: report.failed ?? [],
      };
    } finally {
      await rm(manifestPath, { force: true }).catch(() => undefined);
    }
  }

  // ------------------------------------------------------------------ branch

  /** Turn a detached workspace into a branch, or rename an existing branch checkout. */
  async function createBranch(id, name, options = {}) {
    const result = await gitBranch(id, name, options);
    return { ...result, worktree: requireEntry(id) };
  }

  // ----------------------------------------------------------------- handoff

  /**
   * Move a worktree's work into the Local checkout, then optionally enter Local.
   *
   * Identical-HEAD transfers use independent HEAD-to-files and HEAD-to-index
   * patches. Untracked files are copied without overwriting. Divergent HEADs
   * are refused until a reliable merge plan is available.
   */
  async function handoffToLocal(id, options = {}) {
    return withWorktreeLock(id, async (entry) => {
      const identity=await ensureIdentity(entry, maintenanceRuntime(entry,options,'handoff'), signalFor(options.signal));
      return withRepositoryLock('local-transfer:'+identity.commonDirectory,()=>handoffToLocalOnce(id, options),signalFor(options.signal));
    }, signalFor(options.signal));
  }

  async function handoffToLocalOnce(id, options = {}) {
    const entry = requireEntry(id);
    const runtime = maintenanceRuntime(entry,options,'handoff');
    const signal = signalFor(options.signal);
    const local = entry.repositoryRoot;
    const worktree = entry.worktreePath;
    const steps = [];
    const note = (step, detail = {}) => steps.push({ step, at: new Date().toISOString(), ...detail });

    if (!(await lstat(worktree).then((info) => info.isDirectory(), () => false))) {
      throw new Error('the worktree directory is missing; restore it before handing off');
    }
    const localStatus = await readStatus(runtime, local, signal);
    const worktreeStatus = await readStatus(runtime, worktree, signal);
    note('inspect', { localHead: localStatus.head, worktreeHead: worktreeStatus.head });

    const base = entry.baseCommit;
    // Each layer is relative to the same HEAD. Applying an index delta alone
    // never updates the working file. Divergent HEAD transfers need a separate
    // merge plan and are deliberately refused before touching Local.
    if (localStatus.head !== worktreeStatus.head || localStatus.head === null) {
      return conflictResult('unsupported-divergent-heads', 'Handoff currently requires identical Local and worktree HEADs; no files were changed', {}, steps);
    }
    if (localStatus.conflicts > 0 || worktreeStatus.conflicts > 0) {
      return conflictResult('unresolved-conflicts', 'Resolve index conflicts before Handoff', {}, steps);
    }
    const diffArgs = ['--binary', '--no-color', '--no-ext-diff', '--no-textconv'];
    const committed = '';
    const staged = (await git(runtime, worktree, ['diff', ...diffArgs, '--cached', 'HEAD'], { signal, timeoutMs: 60000 })).stdout;
    const combined = (await git(runtime, worktree, ['diff', ...diffArgs, 'HEAD'], { signal, timeoutMs: 60000 })).stdout;
    const unstaged = (await git(runtime, worktree, ['diff', ...diffArgs], { signal, timeoutMs: 60000 })).stdout;
    const untracked = (await git(runtime, worktree, ['ls-files', '--others', '--exclude-standard', '-z'], { signal })).stdout.split('\0').filter(Boolean);

    const transferPaths = unique([
      ...(await git(runtime, worktree, ['diff', '--name-only', '--no-renames', '-z', 'HEAD'], { signal })).stdout.split('\0'),
      ...(await git(runtime, worktree, ['diff', '--cached', '--name-only', '--no-renames', '-z', 'HEAD'], { signal })).stdout.split('\0'),
      ...untracked,
    ]);
    const plan = {
      local,
      worktree,
      base,
      localHead: localStatus.head,
      worktreeHead: worktreeStatus.head,
      committed: committed.trim().length > 0,
      staged: staged.trim().length > 0,
      unstaged: unstaged.trim().length > 0,
      untracked,
      paths: transferPaths,
      localDirty: localStatus.files.map((file) => file.path),
      worktreeDirty: worktreeStatus.files.map((file) => file.path),
    };
    note('plan', { paths: transferPaths.length });

    if (transferPaths.length === 0) {
      const moved = await finishHandoff(entry, options, steps);
      return { ok: true, state: 'Completed', plan, steps, ...moved };
    }

    // Never overwrite Local work: staging cannot be reproduced safely on a dirty index.
    if (localStatus.staged > 0) {
      return conflictResult('local-index-dirty', 'the Local checkout has staged changes; commit or unstage them before a handoff', plan, steps);
    }
    const overlaps = intersect(localStatus.files.map((file) => file.path), transferPaths);
    if (overlaps.length > 0) {
      return conflictResult('path-overlap', `Local already has changes in ${overlaps.slice(0, 8).join(', ')}`, plan, steps, overlaps);
    }
    const untrackedConflicts = [];
    for (const relative of untracked) {
      if (await lstat(path.join(local, relative)).then(() => true, () => false)) untrackedConflicts.push(relative);
    }
    if (untrackedConflicts.length > 0) {
      return conflictResult('untracked-exists', `Local already has ${untrackedConflicts.slice(0, 8).join(', ')}`, plan, steps, untrackedConflicts);
    }

    let expectedFiles;
    const localCheckpoint = {
      head: await gitLine(runtime,local,['rev-parse','HEAD'],{signal}),
      index: (await git(runtime,local,['ls-files','--stage','-z'],{signal})).stdout,
      files: await fileStates(local,transferPaths),
    };
    const expectedIndex = (await git(runtime, worktree, ['ls-files', '--stage', '-z'], { signal })).stdout;
    try {
      if (/^(120000|160000) /m.test(expectedIndex.replaceAll('\0', '\n'))) throw new Error('symlinks and submodules are not supported by Handoff');
      expectedFiles = await fileStates(worktree, transferPaths);
      // Check the destination parents too; an alias is not a regular target.
      await fileStates(local, transferPaths);
    } catch (error) {
      return conflictResult('unsupported-file-state', error.message, plan, steps);
    }
    // These two patches have independent targets (files and index) and share HEAD.
    for (const [label, text, cached] of [['working files', combined, false], ['index', staged, true]]) {
      if (text.trim().length === 0) continue;
      try {
        await checkPatchText(runtime, local, text, { cached, signal });
      } catch (error) {
        return conflictResult('patch-check-failed', `${label} changes do not apply to Local: ${error.message}`, plan, steps);
      }
    }
    note('validated');

    // Keep the source recovery data even if the subsequent Local write fails.
    const sourceRecovery = await snapshotOnce(id, { sessionId: options.sessionId, signal });
    note('source-snapshot', { directory: sourceRecovery.directory });
    const recovery = (await git(runtime, local, ['stash', 'create'], { signal })).stdout.trim();
    if (recovery) await git(runtime, local, ['update-ref', `refs/worktree-manager-handoff-${randomBytes(8).toString('hex')}`, recovery], { signal });
    note('recovery', { recovery: recovery.length > 0 });
    const currentLocal = {
      head: await gitLine(runtime,local,['rev-parse','HEAD'],{signal}),
      index: (await git(runtime,local,['ls-files','--stage','-z'],{signal})).stdout,
      files: await fileStates(local,transferPaths),
    };
    if (JSON.stringify(localCheckpoint)!==JSON.stringify(currentLocal)
      || JSON.stringify(expectedFiles)!==JSON.stringify(await fileStates(worktree,transferPaths))
      || expectedIndex!==(await git(runtime,worktree,['ls-files','--stage','-z'],{signal})).stdout) {
      return conflictResult('concurrent-modification','source or Local changed during Handoff validation; no transfer applied',plan,steps);
    }

    try {
      if (combined.trim().length > 0) {
        await applyPatchText(runtime, local, combined, { signal });
        note('applied-working-files');
      }
      if (plan.staged) {
        await applyPatchText(runtime, local, staged, { cached: true, signal });
        note('applied-staged');
      }
      if (untracked.length > 0) {
        const report = await copyInto(runtime, { root: local, sourceRoot: worktree, files: untracked, signal });
        if (report.failed.length > 0 || report.skipped.length > 0) throw new Error('untracked copy was not complete');
        note('copied-untracked', { files: report.copied.length });
      }
    } catch (error) {
      const partial = { state: 'RecoveryRequired', error: String(error?.message ?? error), steps, recovery };
      await registry.patch(id, { lifecycle: 'conflict', lastHandoff: partial });
      return { ok: false, ...partial, plan };
    }

    const verification = await verifyTransfer(runtime, { local, worktree, paths: transferPaths, expectedFiles, expectedIndex, signal })
      .catch((error) => ({ ok: false, reason: error.message }));
    note('verified', verification);
    if (!verification.ok) {
      const partial = { state: 'RecoveryRequired', verification, steps, recovery };
      await registry.patch(id, { lifecycle: 'conflict', lastHandoff: partial });
      return { ok: false, ...partial, plan };
    }

    const completed = await finishHandoff(entry, options, steps, { recovery, verification, plan });
    return { ok: true, state: 'Completed', plan, steps, ...completed };
  }

  /** Switch the Session to Local and record the handoff. */
  async function finishHandoff(entry, options, steps, extra = {}) {
    const now = new Date().toISOString();
    const record = {
      direction: 'worktree-to-local',
      completedAt: now,
      sessionId: options.sessionId ?? null,
      recovery: extra.recovery ?? '',
      verification: extra.verification ?? null,
      paths: extra.plan?.paths ?? [],
    };
    const updated = await registry.patch(entry.id, {
      lastHandoff: record,
      lastActivityAt: now,
      lifecycle: 'completed',
    });
    inspectionCache.delete(entry.id);
    return { worktree: updated, entered:false, transferCompleted:true, record,
      navigation:options.enter===false?null:{kind:'local',path:entry.repositoryRoot,worktreeId:entry.id} };
  }

  /** Bring the Session back into the managed worktree it is bound to, or create one. */
  async function handoffToWorktree(options = {}) {
    const sessionId = options.sessionId;
    if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('a Session is required');
    const bound = registry.find((entry) => entry.boundSessionId === sessionId && entry.archived !== true);
    if (bound !== undefined && await lstat(bound.worktreePath).then((info) => info.isDirectory(), () => false)) {
      return { ok: true, reused: true, entered:false, worktree:await inspect(bound,{force:true}),navigation:{kind:'worktree',path:bound.worktreePath,worktreeId:bound.id,sessionId:bound.boundSessionId} };
    }
    const created = await create({
      sessionId,
      name: options.name,
      mode: options.mode ?? 'detached',
      includeLocalChanges: options.includeLocalChanges ?? config.includeLocalChanges,
      includeUntracked: options.includeUntracked ?? config.includeUntracked,
      new: true,
      enter:false,bind:false,independentSession:true,
      signal: options.signal,
    });
    return { ok: true, reused: false, entered:false,worktree: created.worktree, steps: created.steps,navigation:{kind:'worktree',path:created.worktree.worktreePath,worktreeId:created.worktree.id} };
  }

  /** Enter a Local checkout for one Session. */
  async function enterLocal(options = {}) {
    const sessionId = options.sessionId;
    const agent = agentOf(sessionId);
    if (agent === undefined) throw new Error('a live Session is required');
    const entry = typeof options.id === 'string' ? registry.get(options.id) : registry.find((candidate) => candidate.boundSessionId === sessionId);
    const target = entry?.repositoryRoot ?? options.repositoryRoot;
    if (typeof target !== 'string') throw new Error('the Local repository root is unknown for this Session');
    return { ok: true, entered:false,state:'NavigationRequired',directory:target,navigation:{kind:'local',path:target,worktreeId:entry?.id??null} };
  }

  /** Enter one managed worktree for one Session. */
  async function enter(options = {}) {
    return withWorktreeLock(options.id, async (entry) => {
    const sessionId = options.sessionId;
    const agent = agentOf(sessionId);
    if (agent === undefined) throw new Error('a live Session is required');
    if (!(await stat(entry.worktreePath).then((info) => info.isDirectory(), () => false))) {
      throw new Error('the worktree directory is missing; restore it first');
    }
    const facts = await validateBinding(entry, sessionId, entry.bindingMode === 'strict');
    await ensureIdentity(entry, runtimeFor(sessionId), signalFor(options.signal));
    const entered=facts.header===facts.physical;
    const directory = entered ? await ctx.workingDirectory.set(agent, facts.physical, signalFor(options.signal)) : facts.physical;
    const updated = await registry.patch(entry.id, { lastActivityAt: new Date().toISOString(),
      ...(entry.boundSessionId && !entry.bindingMode ? { bindingMode: 'legacy-shared' } : {}) });
    inspectionCache.delete(entry.id);
    return { ok: true, entered,directory, navigation:entered?null:{kind:'worktree',path:directory,worktreeId:entry.id,sessionId:entry.boundSessionId},worktree: await inspect(updated, { force: true }) };
    }, signalFor(options.signal));
  }

  // ------------------------------------------------------ controlled Git service

  /** A fixed command through the shared adapter and verified physical target. */
  function managedGit(entry, args, options = {}) {
    return git({ ...hostRuntime(), gitIdentity: entry.gitIdentity }, entry.gitIdentity.worktreePath, args, options);
  }

  async function withOwnedGit(id, options, action, write, operation) {
    const started=Date.now(),operationId=randomBytes(16).toString('hex'),evidence={gitAttempted:false};
    const caller=agentOf(options.sessionId)?.session?.id??null;
    let target,receipt;
    const record=(phase,details={})=>audit({operationId,phase,operation:action,id:target?.id??id,sessionId:caller,callerIdentified:caller!==null,worktreePath:target?.worktreePath,commonDirectory:target?.gitIdentity?.commonDirectory,...evidence,durationMs:Date.now()-started,...details});
    const mutate=async(entry,args,settings={})=>{
      evidence.gitAttempted=true;
      try{const result=await managedGit(entry,args,settings);evidence.gitExitCode=result.exitCode;evidence.gitSucceeded=result.exitCode===0;return result;}
      catch(error){if(Number.isInteger(error.exitCode)){evidence.gitExitCode=error.exitCode;evidence.gitSucceeded=false;}throw error;}
    };
    try{return await withWorktreeLock(id, async (entry) => {
      target=entry;
      // If intent cannot be persisted, no controlled Git write is attempted.
      try{receipt=await record('started',{outcome:'pending'});}catch(error){const failure=new Error('Git audit unavailable; operation was not executed',{cause:error});failure.name='AuditUnavailableError';throw failure;}
      assertCallerOwns(options.sessionId, entry, action);
      await validateBinding(entry, options.sessionId, entry.bindingMode === 'strict', write);
      const policy = policyFor(options.sessionId);
      if (write && policy.mode === 'read-only') throw new Error('read-only Session cannot write Git metadata');
      const identity = await ensureIdentity(entry, hostRuntime(), signalFor(options.signal));
      if (!entry.bindingMode) await registry.patch(id, { bindingMode: 'legacy-shared' });
      const current = { ...requireEntry(id), gitIdentity: identity };
      const result = await operation(current,mutate);
      // Detect independent changes as well; plugin-owned mutations share this lock.
      await ensureIdentity(current, hostRuntime(), signalFor(options.signal));
      try{receipt=await record('finished',{outcome:result?.ok===false?'failed':'success',head:result?.head});}
      catch(error){return {ok:false,state:'PartialSuccess',gitSucceeded:evidence.gitSucceeded===true,operationSucceeded:result?.ok!==false,result,message:'Operation completed but its audit result could not be saved; verify state before retrying.',audit:{ok:false,errorType:error.name}};}
      return {...result,audit:receipt};
    }, signalFor(options.signal));}catch(error){
      let auditFailure=null;try{await record('finished',{outcome:write&&evidence.gitSucceeded?'partial':'failed',errorType:error.name,errorCode:typeof error.code==='string'?error.code:undefined});}catch(logError){auditFailure={errorType:logError.name};}
      if(write&&evidence.gitSucceeded)return {ok:false,state:'PartialSuccess',gitSucceeded:true,message:'Git write completed, but subsequent verification or metadata update failed; verify state before retrying.',errorType:error.name,audit:auditFailure?{ok:false,...auditFailure}:{ok:true}};
      if(auditFailure)error.auditFailure=auditFailure;
      throw error;
    }
  }

  /**
   * Whether a Session may touch one checkout's Git metadata.
   *
   * The tool's `id` argument is model-chosen, so it is never the authorization:
   * the caller's real Session identity decides, and only an explicit
   * workspace-to-Session binding grants access. A caller whose shell merely sits
   * inside the directory gets no implicit permission.
   */
  function assertCallerOwns(sessionId, entry, action) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new Error(`${action}: the calling Session could not be identified`);
    }
    if (entry.boundSessionId !== sessionId) {
      throw new Error(`${action}: ${entry.id} is not bound to this Session; Git access requires an explicit workspace-to-Session binding`);
    }
    if (!agentOf(sessionId)) throw new Error(`${action}: the owning Session is not live`);
  }

  /** Static child program for a real, confined write probe. */
  const WRITE_PROBE = `
import fs from 'node:fs/promises';
import path from 'node:path';
const [target] = process.argv.slice(1);
const file = path.join(target, '.dsh-write-probe-' + process.pid);
try {
  await fs.writeFile(file, 'probe', { flag: 'wx' });
  await fs.rm(file, { force: true });
  process.stdout.write('ok');
} catch (error) {
  process.stdout.write('denied:' + String((error && error.code) || error));
}
`;

  /** Run one write probe confined by the target Session's own sandbox policy. */
  async function probeWrite(sessionId, target) {
    try {
      const result = await runNode(runtimeFor(sessionId), target, WRITE_PROBE, [target], { timeoutMs: 20000, allowedExitCodes: [0, 1] });
      const output = result.stdout.trim();
      if (output === 'ok') return 'writable';
      if (/^denied:(EACCES|EPERM)$/.test(output)) return 'denied';
      throw new Error('unrecognized write probe result: '+output.slice(0,200));
    } catch (error) {
      const failure=new Error('write probe could not execute: '+error.message,{cause:error});failure.name='WriteProbeError';throw failure;
    }
  }

  /** Append one audit record for a metadata-writing operation. */
  async function audit(record) {
    return auditLog.append({phase:'finished',outcome:'success',...record});
  }

  /** Reject a caller-supplied path that could leave the checkout. */
  function assertRelativePaths(files) {
    if (!Array.isArray(files)) return [];
    return files.map((file) => {
      const text = String(file).replace(/\\/g, '/').trim();
      if (text.length === 0) throw new Error('empty path');
      if (text.startsWith('/') || /^[A-Za-z]:/.test(text) || text.split('/').includes('..')) {
        throw new Error(`refusing an absolute or escaping path: ${file}`);
      }
      return text;
    });
  }

  /** Status and post-stage status use the same pinned, verified target. */
  async function ownedStatus(entry, signal, execute) {
    const status = await readStatus({ ...hostRuntime(), gitIdentity: entry.gitIdentity }, entry.gitIdentity.worktreePath, signal,execute);
    return { ok: true, head: status.head, branch: status.branch, detached: status.detached, files: status.files };
  }

  async function gitStatus(id, options = {}) {
    return withOwnedGit(id, options, 'status', false, (entry,execute) => ownedStatus(entry, signalFor(options.signal),(args,settings)=>execute(entry,args,settings)));
  }

  async function gitDiff(id, options = {}) {
    return withOwnedGit(id, options, 'diff', false, async (entry,execute) => {
      const args = ['diff', '--no-color', '--no-textconv', '--no-ext-diff'];
      if (options.staged === true) args.push('--cached');
      const file = typeof options.file === 'string' && options.file.length > 0 ? options.file : null;
      if (file !== null) args.push('--', assertRelativePaths([file])[0]);
      const result = await execute(entry, args, { signal: signalFor(options.signal), timeoutMs: 60000 });
      return { ok: true, patch: result.stdout, file };
    });
  }

  async function gitStage(id, files, options = {}) {
    return withOwnedGit(id, options, 'stage', true, async (entry,mutate) => {
      const list = assertRelativePaths(files);
      const result = await mutate(entry, list.length > 0 ? ['add', '--', ...list] : ['add', '-A'], { signal: signalFor(options.signal) });
      return { ok: true, stdout: result.stdout.trim(), status: await ownedStatus(entry, signalFor(options.signal)) };
    });
  }

  async function gitCommit(id, message, options = {}) {
    return withOwnedGit(id, options, 'commit', true, async (entry,mutate) => {
      const text = typeof message === 'string' ? message.trim() : '';
      if (!text) throw new Error('a commit message is required');
      const result = await mutate(entry, ['commit', '-m', text, '--no-verify'], { signal: signalFor(options.signal), allowedExitCodes: [0, 1] });
      const committed = result.exitCode === 0;
      if (!committed) return { ok: false, committed: false, reason: 'nothing to commit, or the commit was refused', stdout: result.stdout.trim(), stderr: result.stderr.trim() };
      const head = (await managedGit(entry, ['rev-parse', 'HEAD'])).stdout.trim();
      await registry.patch(id, { lastActivityAt: new Date().toISOString() });
      inspectionCache.delete(id);
      return { ok: true, committed: true, head, stdout: result.stdout.trim() };
    });
  }

  async function gitBranch(id, name, options = {}) {
    return withOwnedGit(id, options, 'create branch', true, async (entry,mutate) => withRepositoryLock(`common:${entry.gitIdentity.commonDirectory}`, async () => {
      const branch = String(name ?? '').trim();
      if (!branch) throw new Error('a branch name is required');
      const signal = signalFor(options.signal);
      // Exit 1 here means "this is not a valid ref name", not a broken command.
      const validRef = await managedGit(entry, ['check-ref-format', `refs/heads/${branch}`], { signal, allowedExitCodes: [0, 1] });
      if (validRef.exitCode !== 0) throw new Error(`invalid branch name: ${JSON.stringify(branch)} (git check-ref-format rejected it)`);
      const existing = await managedGit(entry, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { signal, allowedExitCodes: [0, 1] });
      if (existing.exitCode === 0) throw new Error(`branch already exists: ${branch}`);
      await mutate(entry, ['switch', '-c', branch, '--no-guess'], { signal });
      const after = (await managedGit(entry, ['symbolic-ref', '-q', '--short', 'HEAD'], { signal })).stdout.trim();
      if (after !== branch) throw new Error('branch creation did not take effect');
      const head = (await managedGit(entry, ['rev-parse', 'HEAD'], { signal })).stdout.trim();
      await registry.patch(id, { branch, headMode: 'branch', lastActivityAt: new Date().toISOString() });
      inspectionCache.delete(id);
      worktreeListCache.delete(entry.repositoryRoot);
      return { ok: true, branch, head };
    }));
  }

  // -------------------------------------------------------------- snapshots

  /**
   * Persist a recovery point: a protected ref for every commit the workspace
   * can reach, separate working/index patches, and bounded raw file payload.
   */
  async function snapshot(id, options = {}) {
    return withWorktreeLock(id, async (entry) => {
      await ensureIdentity(entry, maintenanceRuntime(entry,options,'snapshot'), signalFor(options.signal));
      return snapshotOnce(id, options);
    }, signalFor(options.signal));
  }

  async function snapshotOnce(id, options = {}) {
    const entry = requireEntry(id);
    const runtime = maintenanceRuntime(entry,options,'snapshot');
    const signal = signalFor(options.signal);
    const status = await readStatus(runtime, entry.worktreePath, signal);
    if (status.head === null) throw new Error('worktree has no HEAD to snapshot');
    const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`;
    const directory = path.join(snapshotRoot(entry), stamp);
    if (!isInside(metadataDirectory(), directory)) throw new Error('snapshot path escapes the plugin data directory');
    await mkdir(directory, { recursive: true });
    // An interrupted attempt is never mistaken for a complete recovery point.
    await writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ id, schemaVersion: 2, complete: false, omitted: ['snapshot interrupted'] }), 'utf8');
    await registry.patch(id, { snapshotState: 'incomplete' });
    let sourceState;
    try {
      sourceState = await checkoutState(runtime, entry.worktreePath, signal);
      if (sourceState.head !== status.head) throw new Error('HEAD changed during snapshot');
    } catch (error) {
      await writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ id, schemaVersion: 2, complete: false, omitted: [{ reason: error.message }] }, null, 2), 'utf8');
      throw error;
    }
    const tracked = new Set((await git(runtime, entry.worktreePath, ['ls-files', '-z'], { signal })).stdout.split('\0').filter(Boolean));
    const omitted = [];
    let payloadBytes = 0;
    // Keep raw bytes for tracked files as well. A diff may hide differences
    // after line-ending/clean conversion; it is not a complete byte backup.
    for (const file of sourceState.files) {
      payloadBytes += file.size;
      if (payloadBytes > SNAPSHOT_MAX_BYTES) omitted.push({ path: file.path, reason: 'snapshot payload exceeds 64 MiB', bytes: file.size });
    }
    if (omitted.length > 0) {
      await writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ id, schemaVersion: 2, complete: false, truncated: true, omitted }, null, 2), 'utf8');
      throw new Error(`snapshot incomplete: 64 MiB capacity exceeded (${omitted.map((file) => file.path).join(', ')}); nothing was deleted`);
    }

    // Protection first: a flat ref name needs no new directory under .git/refs,
    // which is the step that fails on locked-down or very long repository paths.
    const ref = refForWorktree(`${entry.id}/${stamp}`);
    let refSaved = false;
    let refError = null;
    try {
      await git(runtime, entry.repositoryRoot, ['update-ref', ref, status.head], { signal });
      refSaved = true;
    } catch (error) {
      refError = String(error?.message ?? error);
    }

    const diffArgs = ['--binary', '--no-color', '--no-ext-diff', '--no-textconv'];
    const patch = (await git(runtime, entry.worktreePath, ['diff', ...diffArgs, 'HEAD'], { signal, timeoutMs: 60000 })).stdout;
    if (patch.trim().length > 0) await writeFile(path.join(directory, 'worktree.patch'), patch, 'utf8');
    const stagedPatch = (await git(runtime, entry.worktreePath, ['diff', ...diffArgs, '--cached', 'HEAD'], { signal, timeoutMs: 60000 })).stdout;
    if (stagedPatch.trim().length > 0) await writeFile(path.join(directory, 'index.patch'), stagedPatch, 'utf8');

    // The physical inventory includes ignored files too; no silent discard of
    // .env, build output or files that Git intentionally hides from status.
    const untracked = sourceState.files.map((file) => file.path);
    const fileRecords = [];
    let totalBytes = 0;
    let truncated = false;
    for (const relative of untracked) {
      const absolute = path.join(entry.worktreePath, relative);
      const destination = path.join(directory, 'untracked', relative);
      if (!isInside(directory, destination)) throw new Error('snapshot destination escapes its root');
      const info = await lstat(absolute).catch(() => undefined);
      if (info === undefined || !info.isFile() || info.isSymbolicLink()) throw new Error(`snapshot source changed: ${relative}`);
      if (totalBytes + info.size > SNAPSHOT_MAX_BYTES) {
        truncated = true;
        throw new Error(`snapshot incomplete: 64 MiB capacity exceeded (${relative})`);
      }
      await mkdir(path.dirname(destination), { recursive: true });
      await copyFile(absolute, destination);
      totalBytes += info.size;
      fileRecords.push({ path: relative, size: info.size, sha256: await hashFile(destination) });
    }

    // Fallback protection when the repository refuses a ref: a self-contained
    // bundle keeps every reachable commit without touching .git/refs at all.
    let bundle = null;
    if (!refSaved) {
      const bundlePath = path.join(directory, 'commits.bundle');
      const created = await git(runtime, entry.worktreePath, ['bundle', 'create', bundlePath, 'HEAD'], { signal, timeoutMs: 120000, allowedExitCodes: [0, 128] });
      if (created.exitCode !== 0) {
        throw new Error(`could not protect commit ${status.head}: the repository refused a protection ref (${refError}) and the fallback bundle failed (${created.stderr.trim() || 'no output'}). Nothing was deleted.`);
      }
      bundle = { file: 'commits.bundle', bytes: (await stat(bundlePath)).size, sha256: await hashFile(bundlePath) };
    }

    const manifest = {
      schemaVersion: 2,
      complete: true,
      omitted: [],
      sourceState,
      id: entry.id,
      snapshot: stamp,
      createdAt: new Date().toISOString(),
      worktreePath: entry.worktreePath,
      repositoryRoot: entry.repositoryRoot,
      baseCommit: entry.baseCommit,
      head: status.head,
      branch: status.branch,
      detached: status.detached,
      ref: refSaved ? ref : null,
      refError,
      bundle,
      patch: patch.trim().length > 0 ? { bytes: Buffer.byteLength(patch), sha256: digest(patch) } : null,
      stagedPatch: stagedPatch.trim().length > 0 ? { bytes: Buffer.byteLength(stagedPatch), sha256: digest(stagedPatch) } : null,
      payload: fileRecords,
      untracked: fileRecords.filter((file) => !tracked.has(file.path)),
      truncated,
      boundSessionId: entry.boundSessionId ?? null,
    };
    await writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

    const verified = await verifySnapshot(entry, directory, manifest, runtime, signal);
    if (!verified.ok) throw new Error(`snapshot verification failed: ${verified.reason}`);
    if (JSON.stringify(sourceState) !== JSON.stringify(await checkoutState(runtime, entry.worktreePath, signal))) {
      manifest.complete = false;
      manifest.omitted.push('source changed during snapshot');
      await writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
      throw new Error('snapshot incomplete: source changed during capture; nothing was deleted');
    }
    await registry.patch(entry.id, { snapshotId: path.relative(metadataDirectory(), directory).split(path.sep).join('/'), snapshotState: 'complete' });
    return { ok: true, manifest, directory, verified };
  }

  /** Prove a snapshot is readable and still protected before anything is deleted. */
  async function verifySnapshot(entry, directory, manifest, runtime, signal) {
    const stored = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
    if (stored.truncated === true || manifest.truncated === true || stored.complete === false || manifest.complete === false) return { ok: false, reason: 'incomplete snapshot (truncated or interrupted)' };
    if (stored.schemaVersion !== 2 || manifest.schemaVersion !== 2 || stored.complete !== true || !stored.sourceState) return { ok: false, reason: 'legacy snapshot completeness is unverified; create a new snapshot before deleting' };
    if (stored.omitted?.length !== 0 || manifest.omitted?.length !== 0) return { ok: false, reason: 'snapshot contains omitted files' };
    if (stored.head !== manifest.head) return { ok: false, reason: 'manifest head mismatch' };
    if (typeof manifest.ref === 'string' && manifest.ref.length > 0) {
      const resolved = await git(runtime, entry.repositoryRoot, ['rev-parse', '--verify', '--quiet', `${manifest.ref}^{commit}`], { signal, allowedExitCodes: [0, 1] });
      if (resolved.exitCode !== 0 || resolved.stdout.trim() !== manifest.head) return { ok: false, reason: 'the protection ref does not resolve to the recorded commit' };
    } else if (manifest.bundle !== null && manifest.bundle !== undefined) {
      const bundlePath = path.join(directory, manifest.bundle.file);
      const info = await stat(bundlePath).catch(() => undefined);
      if (info === undefined || info.size !== manifest.bundle.bytes) return { ok: false, reason: 'the recorded commit bundle is missing or changed' };
      if(manifest.bundle.sha256 && await hashFile(bundlePath)!==manifest.bundle.sha256)return {ok:false,reason:'commit bundle checksum mismatch'};
      const heads = await git(runtime, entry.repositoryRoot, ['bundle', 'list-heads', bundlePath], { signal, timeoutMs: 60000, allowedExitCodes: [0, 128] });
      if (heads.exitCode !== 0 || !heads.stdout.includes(manifest.head)) return { ok: false, reason: 'the commit bundle does not contain the recorded commit' };
    } else {
      return { ok: false, reason: 'the snapshot records neither a protection ref nor a commit bundle' };
    }
    for (const [name, record] of [['worktree.patch', manifest.patch], ['index.patch', manifest.stagedPatch]]) {
      if (record == null) continue;
      const file = path.join(directory, name);
      const info = await stat(file).catch(() => undefined);
      if (info === undefined || info.size !== record.bytes || await hashFile(file) !== record.sha256) return { ok: false, reason: `recorded ${name} is missing or changed` };
    }
    if (!Array.isArray(manifest.payload) || manifest.payload.length !== manifest.sourceState.files.length) return { ok: false, reason: 'snapshot payload inventory is incomplete' };
    for (const record of manifest.payload) {
      const expected = manifest.sourceState.files.find((file) => file.path === record.path);
      if (!expected || expected.sha256 !== record.sha256 || expected.size !== record.size) return { ok: false, reason: `payload differs from source: ${record.path}` };
      const info = await stat(path.join(directory, 'untracked', record.path)).catch(() => undefined);
      if (info === undefined || info.size !== record.size || await hashFile(path.join(directory, 'untracked', record.path)) !== record.sha256) return { ok: false, reason: `snapshot file ${record.path} is missing or changed` };
    }
    return { ok: true, ref: manifest.ref };
  }

  /** Snapshots live in the plugin's own data directory, never beside checkouts. */
  function snapshotRoot(entry) {
    return path.join(metadataDirectory(), 'snapshots', entry.repositoryId, entry.id);
  }

  /** Latest verifiable snapshot of one worktree; incomplete attempts are skipped. */
  async function latestSnapshot(entry) {
    const root = snapshotRoot(entry);
    const stamps = await readdir(root).catch(() => []);
    if (stamps.length === 0) return undefined;
    for (const stamp of stamps.sort().reverse()) {
      const directory = path.join(root, stamp);
      const text = await readFile(path.join(directory, 'manifest.json'), 'utf8').catch(() => undefined);
      if (text === undefined) continue;
      try {
        return { directory, manifest: JSON.parse(text) };
      } catch {
        continue;
      }
    }
    return undefined;
  }

  /** Recreate a deleted checkout from its latest verified snapshot. */
  async function restore(id, options = {}) {
    return withWorktreeLock(id, async entry => {
      const pending=entry.recovery&&entry.recovery.phase!=='Completed';
      if(entry.archived&&!entry.retainedPath&&(!entry.deletion||entry.recovery?.phase==='Completed')&&!pending&&await stat(entry.worktreePath).then(info=>info.isDirectory(),()=>false)){
        await ensureIdentity(entry,maintenanceRuntime(entry,options,'restore archive'),signalFor(options.signal));
        const updated=await registry.patch(id,{archived:false,lifecycle:entry.beforeArchiveLifecycle==='completed'?'completed':'ready',lastActivityAt:new Date().toISOString()});inspectionCache.delete(id);
        return {ok:true,state:'Unarchived',restoredFrom:'existing-checkout',bytesFreed:0,worktree:await inspect(updated,{force:true})};
      }
      return restoreOnce(id, options);
    }, signalFor(options.signal));
  }

  async function restoreOnce(id, options = {}) {
    let entry=requireEntry(id);const runtime=maintenanceRuntime(entry,options,'restore'),signal=signalFor(options.signal);
    const latest=entry.recovery?.directory ? {directory:entry.recovery.directory,manifest:JSON.parse(await readFile(path.join(entry.recovery.directory,'manifest.json'),'utf8'))} : await latestSnapshot(entry);
    if(!latest)throw new Error('no snapshot is recorded for this worktree');
    const verified=await verifySnapshot(entry,latest.directory,latest.manifest,runtime,signal);
    if(!verified.ok){await registry.patch(id,{snapshotState:latest.manifest.truncated||latest.manifest.complete===false?'incomplete':'unverified'});throw new Error('restore refused: '+verified.reason);}
    const manifest=latest.manifest;
    const sameState=async directory=>JSON.stringify(await checkoutState(runtime,directory,signal))===JSON.stringify(manifest.sourceState);
    const journal={...(entry.recovery??{}),directory:latest.directory,attempts:[...(entry.recovery?.attempts??[])],phase:'Preparing'};
    const checkpoint=async phase=>{journal.phase=phase;await registry.patch(id,{recovery:{...journal}});};
    let staging=null;
    try{
      if(await lstat(entry.worktreePath).then(()=>true,()=>false)){
        if(!entry.recovery&&!entry.deletion)throw new Error('worktree path already exists: '+entry.worktreePath);
        if(!(await sameState(entry.worktreePath)))throw new Error('existing recovery directory has different contents; retained without overwriting');
        staging=entry.worktreePath;
      }else if(entry.retainedPath&&await stat(entry.retainedPath).then(i=>i.isDirectory(),()=>false)){
        if(!(await sameState(entry.retainedPath)))throw new Error('retained checkout changed after deletion; recovery required, all files retained at '+entry.retainedPath);
        staging=entry.retainedPath;
      }else{
        const prior=journal.attempts.at(-1)?.path;
        if(prior&&await stat(prior).then(i=>i.isDirectory(),()=>false)&&await sameState(prior).catch(()=>false))staging=prior;
        if(!staging){
          staging=path.join(entry.poolRoot,entry.repositoryId,'.restore-'+entry.id+'-'+randomBytes(8).toString('hex'));
          journal.attempts.push({path:staging,createdAt:new Date().toISOString()});
          await checkpoint('Preparing');
          if(manifest.bundle&&manifest.ref==null){
            const result=await git(runtime,entry.repositoryRoot,['bundle','unbundle',path.join(latest.directory,manifest.bundle.file)],{signal});
            if(result.exitCode!==0)throw new Error('bundle restoration failed');
          }
          await runNode(runtime,entry.repositoryRoot,PREPARE_DIRECTORY,[entry.poolRoot,staging],{signal});
          await withRepositoryLock(entry.repositoryRoot,()=>git(runtime,entry.repositoryRoot,['worktree','add','--detach','--',staging,manifest.head],{signal}),signal);
          await checkpoint('Restoring');
          if(manifest.patch)await applyPatchText(runtime,staging,await readFile(path.join(latest.directory,'worktree.patch'),'utf8'),{signal});
          if(manifest.stagedPatch)await applyPatchText(runtime,staging,await readFile(path.join(latest.directory,'index.patch'),'utf8'),{cached:true,signal});
          if(manifest.payload.length){
            const report=await copyInto(runtime,{root:staging,sourceRoot:path.join(latest.directory,'untracked'),files:manifest.payload.map(record=>record.path),overwrite:true,signal});
            if(report.failed.length||report.skipped.length)throw new Error('restore copy was incomplete; partial directory retained');
          }
        }
      }
      await checkpoint('Verifying');
      if(!(await sameState(staging)))throw new Error('restore verification failed; files and recovery data retained');
      await readIdentity(runtime,{...entry,worktreePath:staging},signal);
      await withRepositoryLock(entry.repositoryRoot,async()=>{
        if(manifest.branch){
          const current=await gitLine(runtime,staging,['symbolic-ref','-q','--short','HEAD'],{signal,allowedExitCodes:[0,1]});
          if(current!==manifest.branch){
            const ref=await git(runtime,staging,['show-ref','--verify','--quiet','refs/heads/'+manifest.branch],{signal,allowedExitCodes:[0,1]});
            if(ref.exitCode===0){if(await gitLine(runtime,staging,['rev-parse','refs/heads/'+manifest.branch],{signal})!==manifest.head)throw new Error('saved branch moved; restore refused without forcing it');await git(runtime,staging,['switch','--no-guess',manifest.branch],{signal});}
            else await git(runtime,staging,['switch','-c',manifest.branch,'--no-guess'],{signal});
          }
        }else{
          const current=await gitLine(runtime,staging,['symbolic-ref','-q','--short','HEAD'],{signal,allowedExitCodes:[0,1]});
          if(current)await git(runtime,staging,['switch','--detach',manifest.head],{signal});
        }
        await checkpoint('Publishing');
        if(!samePath(staging,entry.worktreePath)){
          if(!(await sameState(staging)))throw new Error('restored files changed before publish; retained');
          await git(runtime,entry.repositoryRoot,['worktree','move','--',staging,entry.worktreePath],{signal});
        }
      },signal);
      if(!(await sameState(entry.worktreePath)))throw new Error('external modification during publish; checkout retained for recovery');
      const restoredBranch=await gitLine(runtime,entry.worktreePath,['symbolic-ref','-q','--short','HEAD'],{signal,allowedExitCodes:[0,1]});
      if(restoredBranch!==(manifest.branch??''))throw new Error('restored branch mode differs; checkout retained for recovery');
      const gitIdentity=await readIdentity(runtime,entry,signal);
      if(entry.gitIdentity&&gitIdentity.commonDirectory!==entry.gitIdentity.commonDirectory)throw new Error('restored repository identity mismatch');
      journal.phase='Completed';
      const updated=await registry.patch(id,{gitIdentity,identityState:'verified',identityError:null,lifecycle:'ready',archived:false,branch:manifest.branch??null,headMode:manifest.detached?'detached':'branch',baseCommit:manifest.baseCommit,removedAt:null,missing:false,retainedPath:null,recovery:journal,lastActivityAt:new Date().toISOString()});
      inspectionCache.delete(id);worktreeListCache.clear();
      return {ok:true,worktree:await inspect(updated,{force:true}),restoredFrom:latest.directory,recovery:journal};
    }catch(error){journal.phase='RecoveryRequired';journal.error=error.message;await registry.patch(id,{recovery:journal}).catch(()=>{});throw error;}
  }

  // ---------------------------------------------------------------- removal

  /** Remove one managed checkout after proving a recovery point exists. */
  async function remove(id, options = {}) {
    return withWorktreeLock(id, async (entry) => {
      if (await lstat(entry.worktreePath).then(() => true, () => false)) await ensureIdentity(entry, runtimeFor(options.sessionId), signalFor(options.signal));
      return removeOnce(id, options);
    }, signalFor(options.signal));
  }

  async function removeOnce(id, options = {}) {
    const entry = requireEntry(id);
    const runtime = runtimeFor(options.sessionId);
    const signal = signalFor(options.signal);
    const live = await inspect(entry, { force: true, sessionId: options.sessionId });
    if (!live.exists && entry.retainedPath && entry.deletion) {
      const latest=await latestSnapshot(entry);
      if(!latest || JSON.stringify(await checkoutState(runtime,entry.retainedPath,signal))!==JSON.stringify(latest.manifest.sourceState)) throw new Error('retained checkout requires recovery; files preserved');
      await registry.patch(id,{archived:true,lifecycle:'archived',deletion:{...entry.deletion,phase:'Completed'}});
      return {ok:true,reused:true,state:'Archived',legacyRetention:true,bytesFreed:0,snapshot:latest.manifest,retainedPath:entry.retainedPath,physicalFilesRetained:true,branchDeleted:false};
    }
    const protections = [];
    const usable = live.worktreeValid !== false;
    // The protection switch governs whether `force` may override the guard rails
    // that exist to stop an accidental click. It never disables the recovery-point
    // requirement or the conflict refusal, which the specification marks as
    // non-downgradable.
    const mayForce = options.force === true && config.destructiveProtection !== true;
    if (entry.pinned === true && !mayForce) protections.push('pinned');
    if (usable && live.inUse === true && !mayForce) protections.push('a live Session is working in it');
    if (usable && live.sessionActive === true && live.inUse !== true && !mayForce) protections.push('an active Session is bound to it');
    if (live.conflicts > 0) protections.push('it has unresolved merge conflicts');

    let snapshotInfo = null;
    if (live.exists && (!usable || live.error !== null)) protections.push('Git state could not be verified; directory retained');
    if (protections.length > 0) {
      return { ok: false, state: 'Protected', protections, forceAllowed: config.destructiveProtection !== true, worktree: live };
    }
    // force and the old internal skipSnapshot flag never bypass recovery.
    // Capture clean checkouts too: ignored files are invisible to git status.
    if (live.exists) {
      snapshotInfo = await snapshotOnce(id, { sessionId: options.sessionId, signal });
      if (snapshotInfo.verified.ok !== true) throw new Error('no complete recovery point; nothing was deleted');
      if (JSON.stringify(snapshotInfo.manifest.sourceState) !== JSON.stringify(await checkoutState(runtime, entry.worktreePath, signal))) throw new Error('worktree changed after snapshot; nothing was deleted');
    }

    if(options.deleteBranch===true)throw new Error('branch deletion refused: removed checkout is retained for recovery');
    if(!live.exists)throw new Error('missing checkout cannot be deleted without a new recovery description');
    const retainedPath=path.join(entry.poolRoot,entry.repositoryId,'.retained-'+entry.id+'-'+randomBytes(8).toString('hex'));
    await mkdir(path.dirname(retainedPath),{recursive:true});
    const snapshotId=path.relative(metadataDirectory(),snapshotInfo.directory).split(path.sep).join('/');
    const deletion={phase:'Preparing',id:entry.id,gitIdentity:entry.gitIdentity,detached:snapshotInfo.manifest.detached,createdAt:new Date().toISOString(),snapshotId,head:snapshotInfo.manifest.head,baseCommit:entry.baseCommit,repositoryRoot:entry.repositoryRoot,branch:snapshotInfo.manifest.branch,boundSessionId:entry.boundSessionId,workspaceId:entry.workspaceId??null};
    await registry.patch(id,{retainedPath,deletion});
    await withRepositoryLock(entry.repositoryRoot,async()=>{
      if(JSON.stringify(await checkoutState(runtime,entry.worktreePath,signal))!==JSON.stringify(snapshotInfo.manifest.sourceState))throw new Error('source changed before retention; nothing was deleted');
      await git(runtime,entry.repositoryRoot,['worktree','move','--',entry.worktreePath,retainedPath],{signal});
    },signal);
    if(JSON.stringify(await checkoutState(runtime,retainedPath,signal))!==JSON.stringify(snapshotInfo.manifest.sourceState)){
      await registry.patch(id,{deletion:{...deletion,phase:'RecoveryRequired',error:'external modification during retention'}});
      throw new Error('checkout changed during removal; all files retained at '+retainedPath);
    }
    const branchDeleted=false;
    await registry.patch(id, {
      archived: true,
      deletion: {...deletion,phase:'Completed'},
      removedAt: new Date().toISOString(),
      lifecycle: 'archived',
      snapshotId: snapshotInfo === null || snapshotInfo === undefined
        ? entry.snapshotId ?? null
        : path.relative(metadataDirectory(), snapshotInfo.directory).split(path.sep).join('/'),
    });
    inspectionCache.delete(id);
    worktreeListCache.delete(entry.repositoryRoot);
    return { ok: true, state: 'Archived',legacyRetention:true,bytesFreed:0,snapshot: snapshotInfo?.manifest ?? null, branchDeleted, retainedPath, physicalFilesRetained:true };
  }

  /** Pin one workspace so automatic cleanup never considers it. */
  async function pin(id, value, options = {}) {
    const entry = requireEntry(id);
    const updated = await registry.patch(id, { pinned: value !== false, lastActivityAt: new Date().toISOString() });
    return { ok: true, worktree: await inspect(updated, { force: true, sessionId: options.sessionId }) };
  }

  /** Archive (hide) or restore one workspace record without touching Git. */
  async function archive(id, value) {
    return withWorktreeLock(id,async entry=>{
    const archived = value !== false;
    if(!archived&&!(await stat(entry.worktreePath).then(info=>info.isDirectory(),()=>false)))return {ok:false,state:'RestoreRequired',message:'Restore the checkout before unarchiving it',estimatedBytesFreed:0};
    if(!archived)await ensureIdentity(entry,hostRuntime());
    const updated = await registry.patch(id, { archived, beforeArchiveLifecycle:archived?entry.lifecycle:entry.beforeArchiveLifecycle,lifecycle: archived ? 'archived' : entry.beforeArchiveLifecycle==='completed'?'completed':'ready' });
    inspectionCache.delete(id);
    return { ok: true,state:archived?'Archived':'Ready',estimatedBytesFreed:0,bytesFreed:0,message:archived?'Archived; files and Git registration retained. Freed 0 bytes.':'Unarchived',worktree: await inspect(updated, { force: true }) };
    });
  }

  async function requestRemoval(id) {
    requireEntry(id);
    return {ok:false,state:'Unavailable',code:'physical-remove-unavailable',physicalRemovalAvailable:false,estimatedBytesFreed:0,bytesFreed:0,message:'Physical removal has not passed acceptance. Use Archive; no files or Git registration were removed.'};
  }

  async function validateEnvironment(id,options={}) {
    const entry=requireEntry(id),target=options.target==='local'?entry.repositoryRoot:entry.worktreePath;
    const facts=await validateBinding({...entry,worktreePath:target,boundSessionId:null},options.sessionId,true);
    if(await probeWrite(options.sessionId,facts.physical)!=='writable')throw new Error('Session workspace write check failed');
    return {ok:true,headerCwd:facts.header,boundary:facts.boundary,sessionId:options.sessionId,sandboxVerified:true};
  }

  // ---------------------------------------------------------------- cleanup

  /**
   * Enforce the retention ceiling.
   *
   * A candidate is skipped when it is pinned, archived, bound to a live
   * Session, has uncommitted work, or has commits no branch references and no
   * verified snapshot. Cleanup never removes the last workspace.
   */
  async function cleanup(options = {}) {
    if (config.autoCleanup !== true && options.force !== true) return { ok: true, removed: [], skipped: [] };
    const views = await list({ includeArchived: false });
    const retained = Math.max(Number(config.maxRetained) || 0, 1);
    if (views.length <= retained) return { ok: true, removed: [], skipped: [], retained: views.length };
    const orphans = views
      .filter((view) => view.exists && view.pinned !== true && view.sessionActive !== true
        && view.inUse !== true && view.archived !== true)
      .sort((left, right) => String(left.lastActivityAt).localeCompare(String(right.lastActivityAt)));
    const removed = [];
    const skipped = [];
    let total = views.length;
    for (const view of orphans) {
      if (total <= retained) break;
      const entry = registry.get(view.id);
      if (entry === undefined) continue;
      const dirty = view.changed > 0;
      const unpublished = view.head !== null && view.head !== entry.baseCommit && entry.branch === null;
      if (dirty || unpublished) {
        // A stale snapshot is not a recovery point for today's work: capture the
        // current state now and only proceed when the new record verifies.
        const fresh = await snapshot(view.id, { sessionId: options.sessionId }).catch((error) => ({ error: String(error?.message ?? error) }));
        if (fresh.error !== undefined || fresh.verified?.ok !== true) {
          skipped.push({ id: view.id, reason: `could not record a verified recovery point: ${fresh.error ?? 'verification failed'}` });
          continue;
        }
      }
      const outcome = await archive(view.id,true).catch((error) => ({ ok: false, error: String(error?.message ?? error) }));
      if (outcome.ok === true) {
        removed.push(view.id);
        total -= 1;
      } else {
        skipped.push({ id: view.id, reason: outcome.protections?.join(', ') ?? outcome.error ?? 'refused' });
      }
    }
    return { ok: true,state:'Archived',archived:removed,removed:[],bytesFreed:0,estimatedBytesFreed:0,physicalRemovalAvailable:false,message:'Eligible workspaces archived. Freed 0 bytes.',skipped, retained: total };
  }

  // -------------------------------------------------------------- mult-agent

  /** Allocate one isolated workspace for a delegated task, within the concurrency cap. */
  async function allocateAgentWorkspace(options = {}) {
    if (!config.multiAgent) throw new Error('multi-agent workspace allocation is disabled');
    const signal = signalFor(options.signal);
    // The kernel allocation lock is the reservation: held until a durable task
    // checkout exists, released on success, cancellation, exceptions and death.
    return withRepositoryLock('allocation:' + await registry.lockIdentity(), async () => {
      signal.throwIfAborted(); await registry.refresh();
      for (const pending of registry.list().filter(entry=>entry.agentTask&&entry.allocationKey&&entry.lifecycle==='creating')) {
        await registry.patch(pending.id,{agentTask:null,allocationFailure:'interrupted reservation recovered under allocation mutex'});
      }
      const cap = Math.max(Number(config.maxConcurrent)||1,1);
      const allocationKey = createHash('sha256').update(JSON.stringify([options.sessionId ?? 'ui', options.repositoryRoot ?? await directoryOf(options.sessionId,signal), options.requestId ?? options.task ?? options.name ?? randomBytes(8).toString('hex')])).digest('hex');
      const existing = registry.find(entry => entry.allocationKey === allocationKey && !entry.archived);
      if (existing) { const live=await inspect(existing,{force:true}); if(live.worktreeValid && ['ready','running','paused','completed'].includes(existing.lifecycle)) return {ok:true,reused:true,worktree:live,allocated:registry.list().filter(e=>e.agentTask&&!e.archived).length,cap}; throw new Error('previous allocation requires recovery: '+existing.id); }

      const busy = registry.list().filter(entry => entry.agentTask && !entry.archived).length;
      if (busy >= cap) throw new Error('the concurrency cap of ' + cap + ' independent agent workspaces is reached');
      try {
        const result = await create({...options,allocationKey,requestId:options.requestId??'allocation:'+allocationKey,agentTask:options.task ?? 'agent task',enter:false,bind:false,new:true});
        return {ok:true,worktree:result.worktree,allocated:busy+1,cap};
      } catch(error) {
        if (error.worktreeId && registry.get(error.worktreeId)) await registry.patch(error.worktreeId,{agentTask:null,allocationFailure:error.message});
        throw error;
      }
    }, signal);
  }

  // ------------------------------------------------------------------- misc

  /**
   * Bind a checkout to the Workspace and Session it was opened in.
   *
   * The Session identity comes from DSH; this verifies that the Session's header
   * cwd really is the checkout and that the resulting sandbox boundary contains
   * it, so a successful bind is evidence of a real per-checkout boundary rather
   * than a claim.
   */
  async function bindWorkspace(id, options = {}) {
    return withWorktreeLock(id, async (entry) => {
      const sessionId = options.sessionId;
      if (entry.workspaceId && options.workspaceId && entry.workspaceId !== options.workspaceId) {
        throw new Error('Workspace binding mismatch; opening cannot replace the saved Workspace');
      }
      // A legacy owner can reopen its own task, but never acquire a strict label
      // without strict validation. New claims always require strict binding.
      const legacy = entry.boundSessionId === sessionId && entry.bindingMode !== 'strict';
      const facts = await validateBinding(entry, sessionId, !legacy);
      await ensureIdentity(entry, hostRuntime(), signalFor(options.signal));
      if (!legacy) {
        if (await probeWrite(sessionId, facts.physical) !== 'writable') throw new Error('the Session cannot prove writable access to its checkout');
        if (await probeWrite(sessionId, entry.repositoryRoot) !== 'denied') throw new Error('Local write denial could not be verified; refusing strict binding');
      }
      const eventCount = Array.isArray(facts.agent.session.events) ? facts.agent.session.events.length : null;
      const updated = await claimBinding(entry, sessionId, {
        bindingMode: legacy ? 'legacy-shared' : 'strict',
        workspaceId: typeof options.workspaceId === 'string' ? options.workspaceId : entry.workspaceId ?? null,
        sandboxBoundary: facts.boundary, sessionHeaderCwd: facts.header,
        sessionEventCount: eventCount, reusedSession: eventCount !== null && eventCount > 0,
        lastActivityAt: new Date().toISOString(),
      });
      try{await audit({ operation: 'bind-session', id, sessionId,worktreePath:updated.worktreePath,commonDirectory:updated.gitIdentity?.commonDirectory,callerIdentified:true });}
      catch(error){return {ok:false,state:'PartialSuccess',bindingEstablished:true,sessionId,boundary:facts.boundary,headerCwd:facts.header,message:'Session binding and sandbox checks completed, but the audit record failed. Navigation was not requested; retry Open after repairing audit storage.',audit:{ok:false,errorType:error.name},worktree:await inspect(updated,{force:true})};}
      return { ok: true, worktree: await inspect(updated, { force: true }), boundary: facts.boundary, headerCwd: facts.header, reusedSession: eventCount !== null && eventCount > 0 };
    }, signalFor(options.signal));
  }

  /**
   * Move one checkout into the configured pool.
   *
   * Only an unbound already-at-target checkout is a no-op. Real moves refuse
   * until external writers can be verifiably stopped and Sessions reassociated.
   */
  async function migrate(id, options = {}) {
    return withWorktreeLock(id, async (entry) => {
      if (entry.boundSessionId || (await inspect(entry,{force:true})).inUse) throw new Error('migration refused: active or historical Session association must be explicitly reassociated offline');
      const targetRoot = options.targetRoot ?? expandRootTemplate(config.rootDir,{repoRoot:entry.repositoryRoot});
      if (samePath(path.join(targetRoot,entry.repositoryId,entry.id),entry.worktreePath)) return {ok:true,moved:false,path:entry.worktreePath,reason:'already at target'};
      await registry.patch(id,{migration:{state:'Blocked',reason:'external process/write freeze unavailable',targetRoot}});
      throw new Error('migration refused: cannot prove that all external processes and writers are stopped; cross-volume/junction and online migration are unsupported. Original checkout retained.');
    }, signalFor(options.signal));
  }

  /**
   * Reconcile the registry against Git on activation.
   *
   * Registry maintenance is Host work: it runs unconfined, treats an
   * inconclusive Git probe as "unknown" rather than "gone", re-adopts a checkout
   * that is still registered, and discovers worktrees this plugin did not create
   * (the earlier in-repository pool and the official service's
   * `.agents/worktrees`).
   */
  async function reconcile(options = {}) {
    const runtime = hostRuntime();
    const repaired = [];
    for (const candidate of registry.list()) {
      if (candidate.lifecycle === 'creating') continue;
      await withWorktreeLock(candidate.id, async (entry) => {
        if (entry.recovery && entry.recovery.phase !== 'Completed') return;
        const checkoutExists = await stat(entry.worktreePath).then((info) => info.isDirectory(), () => false);
        if (checkoutExists) {
          try {
            await ensureIdentity(entry, runtime);
            if (entry.boundSessionId && !entry.bindingMode) await registry.patch(entry.id, { bindingMode: 'legacy-shared' });
          } catch (error) {
            repaired.push({ id: entry.id, lifecycle: 'repair-required', reason: error.message });
            return;
          }
        }
        const repositoryReachable = await git(runtime, entry.repositoryRoot, ['rev-parse', '--git-dir'], { allowedExitCodes: [0, 128] })
          .then((result) => result.exitCode === 0, () => false);
        if (!repositoryReachable) {
          if (entry.lifecycle !== 'missing' || entry.repositoryReachable !== false) {
            await registry.patch(entry.id, { lifecycle: 'missing', repositoryReachable: false });
            repaired.push({ id: entry.id, lifecycle: 'missing', reason: 'repository unreachable' });
          }
          inspectionCache.delete(entry.id);
          return;
        }
        const registered = await rawWorktreeList(runtime, entry.repositoryRoot)
          .then((list) => list.some((item) => samePath(item.path, entry.worktreePath)), () => null);
        if (checkoutExists && registered === true && entry.archived === true) {
          if(entry.repositoryReachable===false)await registry.patch(entry.id,{repositoryReachable:true});
        } else if (!checkoutExists && entry.archived !== true && entry.lifecycle !== 'error') {
          await registry.patch(entry.id, { lifecycle: 'missing' });
          repaired.push({ id: entry.id, lifecycle: 'missing' });
        } else if (entry.repositoryReachable === false) {
          await registry.patch(entry.id, { repositoryReachable: true });
        }
        inspectionCache.delete(entry.id);
      });
    }
    const adopted = await adoptDiscovered(runtime, options.repositoryRoot).catch(() => ({ adopted: [], diagnostics: { failed: true } }));
    return { ok: true, repaired, adopted: adopted.adopted ?? adopted, adoptDiagnostics: adopted.diagnostics ?? null };
  }

  /**
   * Adopt checkouts Git knows about but the registry does not, so an existing
   * workspace is never invisible: the configured pool, the previous
   * in-repository pool, and the official service's `.agents/worktrees`.
   */
  async function adoptDiscovered(runtime, extraRepository) {
    const adopted = [];
    const diagnostics = { roots: 0, repositories: 0, listed: 0, skippedMissing: 0, skippedForeign: 0, errors: [] };
    const seen = new Set(registry.list().flatMap(entry => [entry.worktreePath,entry.gitIdentity?.worktreePath,entry.retainedPath,...(entry.recovery?.attempts ?? []).map(attempt=>attempt.path)]).filter(Boolean).map(value=>path.resolve(value).toLowerCase()));
    const roots = new Set((await repositories()).map((item) => item.repositoryRoot));
    if (typeof extraRepository === 'string' && extraRepository.length > 0) roots.add(path.resolve(extraRepository));
    for (const agent of ctx.agents.list()) {
      try {
        const directory = ctx.workingDirectory.get(agent.session);
        if (typeof directory === 'string' && directory.length > 0) {
          const root = await git(runtime, directory, ['rev-parse', '--show-toplevel'], { allowedExitCodes: [0, 128] })
            .then((result) => (result.exitCode === 0 ? path.resolve(result.stdout.trim()) : null), () => null);
          if (root !== null) roots.add(root);
        }
      } catch {
        /* a Session without a directory contributes nothing */
      }
    }
    for (const discoveredRoot of roots) {
      const repositoryRoot = await repositoryOf(runtime,discoveredRoot).catch(error=>{diagnostics.errors.push({repositoryRoot:discoveredRoot,error:error.message});return null;});
      if(repositoryRoot===null)continue;
      const list = await rawWorktreeList(runtime, repositoryRoot).catch((error) => {
        diagnostics.errors.push({ repositoryRoot, error: String(error?.message ?? error) });
        return [];
      });
      diagnostics.repositories += 1;
      diagnostics.listed += list.length;
      if (list.length === 0) continue;
      const repoId = repositoryId(repositoryRoot, await canonicalPath(await gitLine(runtime,repositoryRoot,['rev-parse','--path-format=absolute','--git-common-dir'])));
      const poolRoot = expandRootTemplate(config.rootDir, {
        repoRoot: repositoryRoot,
        workspaceRoot: typeof ctx.workingDirectory.defaultDirectory === 'string' ? ctx.workingDirectory.defaultDirectory : undefined,
      });
      for (const item of list) {
        const target = path.resolve(item.path);
        if (seen.has(target.toLowerCase())) continue;
        // A registration whose directory is gone is a stale record, not a workspace.
        if (!(await lstat(target).then((info) => info.isDirectory(), () => false))) {
          diagnostics.skippedMissing += 1;
          continue;
        }
        const legacy = adoptableLocation(repositoryRoot, target, poolRoot);
        if (legacy === null) {
          diagnostics.skippedForeign += 1;
          continue;
        }
        // Recovery artifacts are never ordinary adopted workspaces, even if a
        // concurrent transaction created them after the initial Registry read.
        if (legacy === 'pool' && /^\.(?:retained|restore)-/.test(path.basename(target))) continue;
        const now = new Date().toISOString();
        const physicalIdentity = await readIdentity(runtime,{repositoryRoot,worktreePath:target});
        const adoptedId = 'adopted-' + createHash('sha256').update(physicalIdentity.commonDirectory+'\0'+physicalIdentity.worktreePath).digest('hex').slice(0,24);
        const adoptedEntry = await registry.put({
          id: adoptedId,
          legacyIds: [path.basename(target)],
          idMigration: {strategy:'identity-derived',legacyId:path.basename(target),canonicalId:adoptedId},
          repositoryId: repoId,
          repositoryRoot,
          poolRoot,
          worktreePath: target,
          gitIdentity: physicalIdentity,
          identityState: 'verified',
          displayName: path.basename(target),
          baseCommit: item.head ?? null,
          baseRevision: 'adopted',
          branch: item.branch ?? null,
          headMode: item.branch === null ? 'detached' : 'branch',
          lifecycle: 'ready',
          pinned: false,
          archived: false,
          boundSessionId: null,
          createdBySessionId: null,
          agentTask: null,
          createdAt: now,
          lastActivityAt: now,
          snapshotId: null,
          lastHandoff: null,
          partial: null,
          adopted: true,
          legacy: legacy !== 'pool',
        }).catch(error => { diagnostics.errors.push({path:target,error:error.message});return null; });
        if(adoptedEntry===null)continue;
        seen.add(target.toLowerCase());
        adopted.push({ id: adoptedId, path: target, origin: legacy });
      }
    }
    diagnostics.roots = roots.size;
    diagnostics.adopted = adopted.length;
    return { adopted, diagnostics };
  }

  /** Whether a registered checkout outside the registry is one this plugin may adopt. */
  function adoptableLocation(repositoryRoot, target, poolRoot) {
    if (isInside(poolRoot, target) && !samePath(poolRoot, target)) return 'pool';
    if (isInside(path.join(repositoryRoot, '.agents', 'worktrees'), target)) return 'agents';
    if (isInside(path.join(repositoryRoot, '.worktrees'), target)) return 'legacy-pool';
    return null;
  }

  /** One registry entry or a clear error. */
  function requireEntry(id) {
    const entry = registry.get(id);
    if (entry === undefined) throw new Error(`unknown worktree: ${String(id)}`);
    return entry;
  }

  /** Repositories known to the registry, with their Local checkout. */
  async function repositories() {
    const seen = new Map();
    for (const entry of registry.list()) {
      if (!seen.has(entry.repositoryId)) {
        seen.set(entry.repositoryId, { repositoryId: entry.repositoryId, repositoryRoot: entry.repositoryRoot, poolRoot: entry.poolRoot });
      }
    }
    return [...seen.values()];
  }

  const api = {
    config,
    create,
    list,
    summarize,
    status,
    diff,
    history,
    createBranch,
    handoffToLocal,
    handoffToWorktree,
    enter,
    enterLocal,
    snapshot,
    restore,
    remove,
    pin,
    archive,
    requestRemoval,
    validateEnvironment,
    cleanup,
    allocateAgentWorkspace,
    reconcile,
    repositories,
    inspect,
    checkRoot,
    gitStatus,
    gitDiff,
    gitStage,
    gitCommit,
    gitBranch,
    bindWorkspace,
    migrate,
    registry,
    requireEntry,
  };
  return Object.fromEntries(Object.entries(api).map(([name,value])=>[name,typeof value==='function'&&name!=='requireEntry' ? async(...args)=>{await registry.refresh();return value(...args);} : value]));
}

// ------------------------------------------------------------------ helpers

/** Normalize one child program's JSON report. */
function parseChildReport(stdout) {
  const line = String(stdout ?? '').trim().split(/\r?\n/).filter(Boolean).at(-1);
  if (line === undefined) return { ok: false, error: 'child program produced no report' };
  try {
    return JSON.parse(line);
  } catch {
    return { ok: false, error: `unreadable child report: ${line.slice(0, 200)}` };
  }
}

/** Parse `git worktree list --porcelain -z`. */
export function parseWorktreeList(stdout) {
  const tokens = String(stdout ?? '').split('\0');
  const entries = [];
  let current = null;
  for (const token of tokens) {
    if (token === '') {
      if (current !== null) {
        entries.push(current);
        current = null;
      }
      continue;
    }
    const space = token.indexOf(' ');
    const key = space === -1 ? token : token.slice(0, space);
    const value = space === -1 ? '' : token.slice(space + 1);
    if (key === 'worktree') {
      if (current !== null) entries.push(current);
      current = { path: value, branch: null, detached: false, locked: false, prunable: false, head: null };
      continue;
    }
    if (current === null) continue;
    if (key === 'branch') current.branch = value.replace(/^refs\/heads\//, '');
    else if (key === 'detached') current.detached = true;
    else if (key === 'locked') current.locked = true;
    else if (key === 'prunable') current.prunable = true;
    else if (key === 'HEAD') current.head = value;
  }
  if (current !== null) entries.push(current);
  return entries.filter((entry) => typeof entry.path === 'string' && entry.path.length > 0);
}

/** Parse `git status --porcelain=v1 -z`. */
export function parseStatus(stdout) {
  const tokens = String(stdout ?? '').split('\0');
  const files = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.length < 4) continue;
    const indexStatus = token[0];
    const worktreeStatus = token[1];
    const relative = token.slice(3);
    const record = { path: relative, index: indexStatus, worktree: worktreeStatus, from: null };
    if (indexStatus === 'R' || indexStatus === 'C') {
      const source = tokens[index + 1];
      if (source !== undefined && source.length > 0) {
        record.from = source;
        index += 1;
      }
    }
    files.push(record);
  }
  return files;
}

/** Read the live Git status of one directory. */
async function readStatus(runtime, directory, signal, execute=(args,options)=>git(runtime,directory,args,options)) {
  const headResult = await execute(['rev-parse', 'HEAD'], { signal, allowedExitCodes: [0, 128] });
  const head = headResult.exitCode === 0 ? headResult.stdout.trim() : null;
  const topResult = await execute(['rev-parse', '--show-toplevel'], { signal, allowedExitCodes: [0, 128] });
  const toplevel = topResult.exitCode === 0 ? path.resolve(topResult.stdout.trim()) : null;
  const symbolic = await execute(['symbolic-ref', '-q', '--short', 'HEAD'], { signal, allowedExitCodes: [0, 1] });
  const branch = symbolic.exitCode === 0 ? symbolic.stdout.trim() : null;
  const statusResult = await execute(['status', '--porcelain=v1', '-z', '--untracked-files=all'], { signal, timeoutMs: 60000 });
  const files = parseStatus(statusResult.stdout);
  let staged = 0;
  let unstaged = 0;
  let untracked = 0;
  let conflicts = 0;
  for (const file of files) {
    if (file.index === '?' && file.worktree === '?') {
      untracked += 1;
      continue;
    }
    if (file.index === 'U' || file.worktree === 'U' || (file.index === 'A' && file.worktree === 'A') || (file.index === 'D' && file.worktree === 'D')) {
      conflicts += 1;
      continue;
    }
    if (file.index !== ' ') staged += 1;
    if (file.worktree !== ' ') unstaged += 1;
  }
  return { head, toplevel, branch, detached: branch === null && head !== null, staged, unstaged, untracked, conflicts, files };
}

/** Write one patch and apply it, optionally only to the index. */
async function applyPatchText(runtime, directory, text, options = {}) {
  const file = path.join(await patchScratchDirectory(runtime, directory), `patch-${randomBytes(4).toString('hex')}.patch`);
  await writeFile(file, text, 'utf8');
  try {
    const args = ['apply', '--binary', '--whitespace=nowarn'];
    if (options.cached === true) args.push('--cached');
    args.push(file);
    await git(runtime, directory, args, { signal: options.signal, timeoutMs: 60000 });
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}

/** Validate one patch without touching the tree. */
async function checkPatchText(runtime, directory, text, options = {}) {
  const file = path.join(await patchScratchDirectory(runtime, directory), `check-${randomBytes(4).toString('hex')}.patch`);
  await writeFile(file, text, 'utf8');
  try {
    const args = ['apply', '--binary', '--check', '--whitespace=nowarn'];
    if (options.cached === true) args.push('--cached');
    args.push(file);
    await git(runtime, directory, args, { signal: options.signal, timeoutMs: 60000 });
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}

/** A scratch directory inside the repository's Git directory, never in the work tree. */
async function patchScratchDirectory(runtime, directory) {
  const gitDir = await gitLine(runtime, directory, ['rev-parse', '--absolute-git-dir']);
  const target = path.join(gitDir, 'worktree-manager');
  await mkdir(target, { recursive: true });
  return target;
}

/** Paths touched by one unified diff. */
export function patchPaths(patch) {
  const paths = new Set();
  for (const line of String(patch ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/') || line.startsWith('--- a/')) {
      paths.add(line.slice(6));
    } else if (line.startsWith('rename to ')) {
      paths.add(line.slice(10).trim());
    } else if (line.startsWith('rename from ')) {
      paths.add(line.slice(12).trim());
    }
  }
  return [...paths];
}

/** Compare bytes/deletions and the full index, not merely status path names. */
async function verifyTransfer(runtime, options) {
  const actual = await fileStates(options.local, options.paths);
  const index = (await git(runtime, options.local, ['ls-files', '--stage', '-z'], { signal: options.signal })).stdout;
  const sourceIndex = (await git(runtime, options.worktree, ['ls-files', '--stage', '-z'], { signal: options.signal })).stdout;
  const filesMatch = JSON.stringify(actual) === JSON.stringify(options.expectedFiles);
  const sourceUnchanged = JSON.stringify(await fileStates(options.worktree, options.paths)) === JSON.stringify(options.expectedFiles) && sourceIndex === options.expectedIndex;
  return { ok: filesMatch && index === options.expectedIndex && sourceUnchanged, filesMatch, indexMatch: index === options.expectedIndex, sourceUnchanged };
}

function digest(value) { return createHash('sha256').update(value).digest('hex'); }

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Refuse links in every component, not just the final file. */
async function fileStates(root, paths) {
  const records = [];
  for (const relative of [...new Set(paths)].sort()) {
    const absolute = path.resolve(root, relative);
    if (!isInside(root, absolute) || samePath(root, absolute)) throw new Error(`invalid file path: ${relative}`);
    let current = root;
    for (const part of path.relative(root, absolute).split(path.sep)) {
      current = path.join(current, part);
      const info = await lstat(current).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
      if (info?.isSymbolicLink()) throw new Error(`symbolic link cannot be safely preserved: ${relative}`);
    }
    const info = await lstat(absolute).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    if (info === null) { records.push({ path: relative, missing: true }); continue; }
    if (!info.isFile()) throw new Error(`unsupported non-regular file: ${relative}`);
    records.push({ path: relative, size: info.size, sha256: await hashFile(absolute), executable: process.platform === 'win32' ? false : (info.mode & 0o111) !== 0 });
  }
  return records;
}

/** Physical inventory includes tracked, untracked and ignored regular files. */
async function checkoutState(runtime, directory, signal) {
  const paths = [];
  async function walk(relative = '') {
    for (const item of await readdir(path.join(directory, relative), { withFileTypes: true })) {
      if (relative === '' && item.name === '.git') continue;
      const next = relative ? `${relative}/${item.name}` : item.name;
      if (item.name === '.git' || item.isSymbolicLink()) throw new Error(`cannot safely snapshot link or nested Git metadata: ${next}`);
      if (item.isDirectory()) await walk(next);
      else if (item.isFile()) paths.push(next);
      else throw new Error(`cannot safely snapshot non-regular file: ${next}`);
    }
  }
  await walk();
  const index = (await git(runtime, directory, ['ls-files', '--stage', '-z'], { signal })).stdout;
  if (/^(120000|160000) /m.test(index.replaceAll('\0', '\n'))) throw new Error('snapshots of tracked symlinks or submodules are not supported; checkout retained');
  const flags = (await git(runtime, directory, ['ls-files', '-v', '-z'], { signal })).stdout.split('\0');
  if (flags.some((row) => row && (row[0] === 'S' || row[0] === row[0].toLowerCase()))) throw new Error('assume-unchanged/skip-worktree index flags are not supported; checkout retained');
  return { head: await gitLine(runtime, directory, ['rev-parse', 'HEAD'], { signal }), index, files: await fileStates(directory, paths) };
}

/** Build one conflict result in the documented shape. */
function conflictResult(code, message, plan, steps, paths = []) {
  return { ok: false, state: 'Conflict', code, message, plan, steps, paths };
}

function unique(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.length > 0))];
}

function intersect(left, right) {
  const rightSet = new Set(right);
  return [...new Set(left.filter((value) => rightSet.has(value)))];
}

function samePath(left, right) {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

/**
 * The recovery ref for one workspace.
 *
 * A flat name (`refs/worktree-manager-<hash>`) needs no new directory under
 * `.git/refs`, so it keeps working on locked-down and very long repository
 * paths where `refs/worktree-manager/<id>` cannot be created.
 */
export function refForWorktree(id) {
  const digest = createHash('sha1').update(String(id)).digest('hex').slice(0, 16);
  return `refs/worktree-manager-${digest}`;
}

/** The plugin's own metadata directory (never inside a repository). */
export function metadataDirectory() {
  return path.join(dshHome(), 'worktree-manager');
}
