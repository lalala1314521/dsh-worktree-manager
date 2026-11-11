/**
 * Model-facing tools over the Worktree Manager.
 *
 * The agent is the primary caller here: it can create an isolated checkout for a
 * delegated task, inspect the real Git state of every workspace, hand work back
 * to Local, and clean up under the same protections the panel uses.
 *
 * Definitions are plain JSON Schema because this bundle cannot import
 * `@deepseek-ai/dsh-tools` to run the author-schema compiler.
 */

/** Render one JSON value as a single text block. */
function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
}

/** Shared result envelope: every tool resolves to an object. */
const RESULT = { type: 'object', additionalProperties: true };

/** Present one worktree compactly, with every field present and JSON-safe. */
function summary(view) {
  const value = view ?? {};
  const orNull = (input) => (input === undefined ? null : input);
  return {
    id: orNull(value.id),
    name: orNull(value.displayName ?? value.name),
    repositoryRoot: orNull(value.repositoryRoot),
    path: orNull(value.worktreePath ?? value.path),
    lifecycle: orNull(value.lifecycle),
    exists: orNull(value.exists),
    head: orNull(value.headShort),
    branch: orNull(value.branch),
    detached: orNull(value.detached),
    baseCommit: orNull(value.baseCommit),
    aheadCommits: orNull(value.aheadCommits),
    changed: orNull(value.changed),
    staged: orNull(value.staged),
    unstaged: orNull(value.unstaged),
    untracked: orNull(value.untracked),
    conflicts: orNull(value.conflicts),
    pinned: orNull(value.pinned),
    archived: orNull(value.archived),
    boundSessionId: orNull(value.boundSessionId),
    bindingMode: value.bindingMode ?? (value.boundSessionId ? 'legacy-shared' : 'unbound'),
    identityState: value.identityState ?? 'unverified',
    identityError: orNull(value.identityError),
    recoveryState: value.recovery?.phase ?? null,
    retainedPath: value.retainedPath ?? null,
    agentTask: orNull(value.agentTask),
    lastActivityAt: orNull(value.lastActivityAt),
    sessionActive: orNull(value.sessionActive),
    location: orNull(value.location),
    error: orNull(value.error),
  };
}

/** The caller's Session id, or a clear failure. */
function sessionIdOf(exec) {
  if (exec.agent === undefined) throw new Error('this tool needs an agent-backed Session');
  return exec.agent.session.id;
}

/** Build one registered tool definition from plain JSON Schema parts. */
function definition(spec) {
  const required = Object.entries(spec.properties ?? {})
    .filter(([, schema]) => schema.required === true)
    .map(([key]) => key);
  const properties = {};
  for (const [key, schema] of Object.entries(spec.properties ?? {})) {
    const { required: _required, ...rest } = schema;
    properties[key] = rest;
  }
  const parameters = { type: 'object', properties };
  if (required.length > 0) parameters.required = required;
  return {
    name: spec.name,
    description: spec.description,
    parameters,
    output: { schema: RESULT, render: renderJson },
    execute: spec.execute,
  };
}

/**
 * Register every worktree tool.
 * @param ctx - Host context providing the tool registry.
 * @param manager - the Worktree Manager service.
 * @returns a disposer for every registration.
 */
export function registerTools(ctx, manager) {
  const disposers = [];

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_create',
    description: 'Allocate a managed detached Git worktree for an independent Session. The source Session cwd, sandbox and Owner do not move. Open the result in the Worktrees UI to create/restore its independent Session and validate its boundary.',
    properties: {
      name: { type: 'string', description: 'Display name; an id is generated from it. Defaults to the repository name plus a timestamp.' },
      repository_root: { type: 'string', description: 'Absolute path of the Git checkout to start from. Defaults to the current working directory.' },
      mode: { type: 'string', enum: ['detached', 'branch'], description: 'Creation mode: "detached" (default) or "branch".' },
      revision: { type: 'string', description: 'Local branch, tag or commit to start from. Defaults to HEAD of the current checkout.' },
      branch: { type: 'string', description: 'Branch name for mode "branch". Defaults to the configured prefix plus the name.' },
      include_local_changes: { type: 'boolean', description: 'Copy the current checkout\'s staged and unstaged tracked changes into the new worktree. Requires starting from HEAD.' },
      include_untracked: { type: 'boolean', description: 'Also copy untracked files when include_local_changes is set.' },
      include_secrets: { type: 'boolean', description: 'Allow copying paths that look like credentials (.env, keys). Off by default.' },
      enter: { type: 'boolean', description: 'Compatibility flag; never migrates this Session. Open the independent Session through the native UI.' },
      new: { type: 'boolean', description: 'Create a second workspace even when this Session already owns a usable one for the repository. Defaults to false (reuse).' },
      request_id: { type: 'string', description: 'Idempotency key: a repeated request with the same id returns the workspace created by the first call.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      const result = await manager.create({
        sessionId,
        repositoryRoot: args.repository_root,
        name: args.name,
        mode: args.mode,
        revision: args.revision,
        branch: args.branch,
        includeLocalChanges: args.include_local_changes,
        includeUntracked: args.include_untracked,
        includeSecrets: args.include_secrets === true,
        enter: false,bind:false,independentSession:true,
        new: args.new === true,
        requestId: args.request_id,
        signal: exec.signal,
      });
      return { ok: true, state:'WorkspaceCreated',sessionEstablished:false,navigationRequired:true,reused: result.reused === true, worktree: summary(result.worktree), steps: result.steps };
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_list',
    description: 'List managed worktrees with their real Git state: HEAD, branch or detached mode, staged/unstaged/untracked counts, conflicts, commits ahead of the base, bound Session and lifecycle.',
    properties: {
      include_archived: { type: 'boolean', description: 'Include archived records.' },
      rescan: { type: 'boolean', description: 'Reconcile the registry against Git first: adopt unregistered checkouts and refresh missing ones.' },
      repository_root: { type: 'string', description: 'Repository to include in the rescan, when it is not known to the registry yet.' },
    },
    async execute(args, exec) {
      if (args.rescan === true) await manager.reconcile({ repositoryRoot: args.repository_root });
      const views = await manager.list({ includeArchived: args.include_archived === true, sessionId: sessionIdOf(exec), signal: exec.signal });
      return { ok: true, count: views.length, worktrees: views.map(summary) };
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_status',
    description: 'Read one worktree in detail: changed files with index/worktree flags, commit history, and optionally the full diff of staged plus unstaged work.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id from worktree_list.' },
      include_diff: { type: 'boolean', description: 'Include the complete diff text. Off by default.' },
      limit: { type: 'number', description: 'Commit history length, 1 to 100. Defaults to 10.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      const view = await manager.status(args.id, { sessionId, signal: exec.signal });
      const history = await manager.history(args.id, { sessionId, limit: args.limit ?? 10, signal: exec.signal });
      const payload = { ok: true, worktree: summary(view), files: view.files, history };
      if (args.include_diff === true) payload.diff = (await manager.diff(args.id, undefined, { sessionId, signal: exec.signal })).patch;
      return payload;
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_switch',
    description: 'Request navigation to the worktree Owner or Local Session. This does not migrate the caller sandbox or immutable Header. The native Client must perform returned navigation requests.',
    properties: {
      id: { type: 'string', description: 'Worktree id to enter. Omit to return to Local.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      if (typeof args.id === 'string' && args.id.length > 0) {
        const result = await manager.enter({ sessionId, id: args.id, signal: exec.signal });
        return {...result,worktree: summary(result.worktree) };
      }
      const result = await manager.enterLocal({ sessionId, signal: exec.signal });
      return result;
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_handoff',
    description: 'Transfer supported file/index changes between equal-HEAD checkouts. Returns a separate Session navigation request; never migrates the caller sandbox or immutable header. Divergent HEADs are refused; application failures preserve recovery data.',
    properties: {
      direction: { type: 'string', required: true, enum: ['to_local', 'to_worktree'], description: 'Handoff direction.' },
      id: { type: 'string', description: 'Worktree id for direction "to_local".' },
      enter: { type: 'boolean', description: 'Return a native Client navigation request after transfer. Never changes this Session Header or sandbox.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      if (args.direction === 'to_worktree') {
        const result = await manager.handoffToWorktree({ sessionId, signal: exec.signal });
        return {...result,worktree:summary(result.worktree)};
      }
      const id = typeof args.id === 'string' && args.id.length > 0
        ? args.id
        : (await manager.list({ sessionId, signal: exec.signal })).find((view) => view.boundSessionId === sessionId)?.id;
      if (id === undefined) throw new Error('no bound worktree; pass an id or use direction "to_worktree" first');
      const result = await manager.handoffToLocal(id, { sessionId, enter: args.enter !== false, signal: exec.signal });
      const payload = { ...result };
      payload.worktree = result.worktree === undefined ? null : summary(result.worktree);
      return payload;
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_branch',
    description: 'Create a branch at the current HEAD of a detached managed worktree, converting it into a branch checkout. Fails when the branch already exists or is checked out elsewhere.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id.' },
      name: { type: 'string', required: true, description: 'New branch name.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      const result = await manager.createBranch(args.id, args.name, { sessionId, signal: exec.signal });
      return {...result,worktree: summary(await manager.status(args.id, { sessionId }))};
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_snapshot',
    description: 'Write a verified recovery point for a worktree: a ref protecting every reachable commit plus the uncommitted patch and untracked payload. Cleanup requires one before deleting a workspace with unreferenced work.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      const result = await manager.snapshot(args.id, { sessionId, signal: exec.signal });
      return { ok: true, directory: result.directory, manifest: result.manifest, verified: result.verified };
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_restore',
    description: 'Restore a removed or missing checkout from a complete verified snapshot, including HEAD, working files and index. Known verified recovery attempts can resume; existing different contents are retained and refused.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      const result = await manager.restore(args.id, { sessionId, signal: exec.signal });
      return { ok: true, worktree: summary(result.worktree), restoredFrom: result.restoredFrom };
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_pin',
    description: 'Pin or unpin a managed worktree. A pinned workspace is never a candidate for automatic retention cleanup.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id.' },
      pinned: { type: 'boolean', description: 'True pins the workspace; false unpins it. Defaults to true.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      const result = await manager.pin(args.id, args.pinned !== false, { sessionId });
      return { ok: true, worktree: summary(result.worktree) };
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_cleanup',
    description: 'Manually archive eligible unused workspaces above the retention count. Full checkout data remains; this frees 0 bytes and never performs physical deletion.',
    properties: {},
    async execute(_args, exec) {
      const sessionId = sessionIdOf(exec);
      const result = await manager.cleanup({ sessionId, force: true });
      return result;
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_migrate',
    description: 'Check a requested migration. Online moves are refused because external-process quiescence cannot be proven; Session-owned, cross-volume and junction migrations require a separately planned offline procedure. Original files are retained.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id.' },
      target_root: { type: 'string', description: 'Destination root; defaults to the configured worktree root.' },
    },
    async execute(args) {
      const result = await manager.migrate(args.id, { targetRoot: args.target_root });
      return { ok: true, moved: result.moved, from: result.from ?? null, to: result.to ?? result.path, head: result.head ?? null, dirtyFiles: result.dirtyFiles ?? null, worktree: result.worktree === undefined ? null : summary(result.worktree) };
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_bind',
    description: 'Bind a checkout to this Session after its own Session was created with that directory as cwd. Fails unless this Session is workspace-write and its sandbox boundary is exactly the checkout, and unless a real confined write inside the checkout succeeds while one in the repository root does not.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id.' },
    },
    async execute(args, exec) {
      const result = await manager.bindWorkspace(args.id, { sessionId: sessionIdOf(exec) });
      return { ok: true, boundary: result.boundary, headerCwd: result.headerCwd, reusedSession: result.reusedSession === true, worktree: summary(result.worktree) };
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_git',
    description: 'Run one controlled Git metadata operation in a managed worktree. Git metadata lives in the shared repository directory, which is outside the Session sandbox, so staging, committing and branching go through this trusted Host service instead of the shell. The service builds the arguments itself, disables hooks, filters, signing and the pager, and only accepts paths inside the named checkout.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id from worktree_list.' },
      action: { type: 'string', required: true, enum: ['status', 'diff', 'stage', 'commit', 'create_branch'], description: 'Operation to run.' },
      files: { type: 'array', items: { type: 'string' }, description: 'Repository-relative paths for stage; the first one selects a diff.' },
      message: { type: 'string', description: 'Commit message for action commit.' },
      name: { type: 'string', description: 'New branch name for action create_branch.' },
      staged: { type: 'boolean', description: 'Diff the index instead of the working tree.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      switch (args.action) {
        case 'status': return manager.gitStatus(args.id, { sessionId, signal: exec.signal });
        case 'diff': return manager.gitDiff(args.id, { file: Array.isArray(args.files) ? args.files[0] : undefined, staged: args.staged === true, sessionId, signal: exec.signal });
        case 'stage': return manager.gitStage(args.id, Array.isArray(args.files) ? args.files : [], { sessionId, signal: exec.signal });
        case 'commit': return manager.gitCommit(args.id, args.message, { sessionId, signal: exec.signal });
        case 'create_branch': return manager.gitBranch(args.id, args.name, { sessionId, signal: exec.signal });
        default: throw new Error(`unknown action: ${String(args.action)}`);
      }
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_remove',
    description: 'Physical Remove Worktree is unavailable until safe deletion passes integration acceptance. This tool refuses without removing data; use Archive in the UI to retain files. Estimated released space is 0 bytes.',
    properties: {
      id: { type: 'string', required: true, description: 'Worktree id.' },
      force: { type: 'boolean', description: 'Override pin and active-Session protection. Destructive operations protection may still refuse.' },
      delete_branch: { type: 'boolean', description: 'Compatibility option. Setting true is refused while the checkout is retained for recovery.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      return manager.requestRemoval(args.id);
    },
  })));

  disposers.push(ctx.tools.register(definition({
    name: 'worktree_agent_workspace',
    description: 'Allocate an isolated worktree for one delegated development task under the configured concurrency cap. The workspace is not attached to this Session; pass its path as the cwd of a subagent.',
    properties: {
      task: { type: 'string', required: true, description: 'Short description of the delegated task; recorded on the workspace.' },
      name: { type: 'string', description: 'Display name for the workspace.' },
      include_local_changes: { type: 'boolean', description: 'Copy this checkout\'s uncommitted tracked changes into the new workspace.' },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec);
      const result = await manager.allocateAgentWorkspace({
        sessionId,
        task: args.task,
        name: args.name,
        includeLocalChanges: args.include_local_changes === true,
        signal: exec.signal,
      });
      return { ok: true, worktree: summary(result.worktree), allocated: result.allocated, cap: result.cap };
    },
  })));

  return () => {
    for (const dispose of disposers) dispose();
  };
}
