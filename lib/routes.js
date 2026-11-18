/**
 * Browser transport for the Worktree Manager panel.
 *
 * Every route sits behind the composition's connection trust fence, validates
 * its own body at the wire, and answers JSON only. Operations that mutate Git or
 * the filesystem are the same manager calls the model tools use, so the panel
 * and the agent can never disagree about what a button does.
 */

/** Exact route paths served by this plugin. */
export const ROUTES = {
  state: '/worktree-manager/api/state',
  create: '/worktree-manager/api/create',
  action: '/worktree-manager/api/action',
  config: '/worktree-manager/api/config',
  diff: '/worktree-manager/api/diff',
  history: '/worktree-manager/api/history',
};

const MAX_BODY_BYTES = 1024 * 1024;

/** Send one JSON payload. */
function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(payload));
}

/** Collect a bounded request body. */
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks, size).toString('utf8');
  if (text.trim().length === 0) return {};
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

/** Present one worktree for the panel. */
function view(view) {
  return {
    id: view.id,
    name: view.displayName,
    repositoryId: view.repositoryId,
    repositoryRoot: view.repositoryRoot,
    path: view.worktreePath,
    lifecycle: view.lifecycle,
    exists: view.exists,
    missing: view.missing === true || view.exists === false,
    registered: view.registered,
    head: view.head,
    headShort: view.headShort,
    branch: view.branch,
    detached: view.detached,
    headMode: view.headMode,
    baseCommit: view.baseCommit,
    baseRevision: view.baseRevision,
    aheadCommits: view.aheadCommits,
    changed: view.changed,
    staged: view.staged,
    unstaged: view.unstaged,
    untracked: view.untracked,
    conflicts: view.conflicts,
    files: view.files,
    gitPending: view.gitPending === true,
    pinned: view.pinned,
    archived: view.archived,
    boundSessionId: view.boundSessionId,
    createdBySessionId:view.createdBySessionId??null,
    physicalRemovalAvailable:false,
    estimatedBytesFreed:0,
    bindingMode: view.bindingMode ?? (view.boundSessionId ? 'legacy-shared' : 'unbound'),
    sessionHeaderCwd: view.sessionHeaderCwd ?? null,
    identityState: view.identityState ?? 'unverified',
    identityError: view.identityError ?? null,
    workspaceId: view.workspaceId ?? null,
    snapshotState: view.snapshotState ?? 'unverified',
    recoveryState: view.recovery?.phase ?? null,
    recovery: view.recovery ?? null,
    retainedPath: view.retainedPath ?? null,
    deletion: view.deletion ?? null,
    agentTask: view.agentTask,
    sessionActive: view.sessionActive,
    inUse: view.inUse === true,
    sessionDirectory: view.sessionDirectory ?? null,
    location: view.location ?? 'unbound',
    createdAt: view.createdAt,
    lastActivityAt: view.lastActivityAt,
    inheritance: view.inheritance ?? null,
    lastHandoff: view.lastHandoff ?? null,
    snapshotId: view.snapshotId ?? null,
    adopted: view.adopted === true,
    legacy: view.legacy === true,
    error: view.error,
  };
}

/**
 * Register the plugin's HTTP surface.
 * @param ctx - Host context with connection, agents and workingDirectory.
 * @param transport - `{ webServer, connection }` resolved by the caller.
 * @param manager - the Worktree Manager service.
 * @param controller - `{ config, writable, updateConfig }`.
 */
export function registerRoutes(ctx, transport, manager, controller) {
  const { webServer } = transport;
  const disposers = [];
  const dispose = () => { for (const remove of disposers.splice(0).reverse()) remove(); };

  /** Reject a request that fails the composition trust fence. */
  const rejected = (req, res) => {
    const connection = transport.getConnection ? transport.getConnection() : transport.connection;
    if (typeof connection?.requestRejection !== 'function') {
      controller.noteHttpState?.({state:'Unavailable',error:'connection service is unavailable'});
      sendJson(res,503,{ok:false,serviceState:'Unavailable',error:'connection service is unavailable'});
      return true;
    }
    const rejection = connection.requestRejection(req);
    if (rejection === undefined) return false;
    res.statusCode = rejection;
    res.end();
    return true;
  };

  /** One exact route with a JSON envelope around a manager call. */
  const route = (path, handler) => {
    try { disposers.push(ctx.effect(() => {
      const remove = webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        try {
          if (rejected(req, res)) return;
          const state=controller.getServiceState?.()??{state:'Ready'};
          controller.noteHttpState?.(state);
          if(state.state!=='Ready'){
            const status=state.state==='Failed'?500:503;
            sendJson(res,status,{ok:false,serviceState:state.state,error:state.error??'Worktree Manager is initializing'});
            return;
          }
          await handler(req, res);
        } catch (error) {
          const missing=String(error?.message??error).startsWith('unknown worktree: ');
          if(!missing)controller.noteHttpState?.({state:'Failed',error:String(error?.message??error)});
          sendJson(res, missing?404:500, { ok: false, serviceState:missing?'Ready':'Failed',error: String(error?.message ?? error),errorType:error?.name??'Error',auditFailure:error?.auditFailure??null,steps: error?.steps ?? null, worktreeId: error?.worktreeId ?? null });
        }
      },
      });
      let active=true;
      return ()=>{if(active){active=false;remove();}};
    }, `worktree-manager: ${path}`)); } catch(error){dispose();throw error;}
  };

  /** Live sessions the panel can bind to a workspace. */
  const liveSessions = () => {
    const sessions = [];
    for (const agent of ctx.agents.list()) {
      const session = agent.session;
      let cwd = null;
      let sandboxMode = null;
      try {
        cwd = ctx.workingDirectory.get(session);
      } catch {
        cwd = null;
      }
      try {
        sandboxMode = ctx.sandboxPolicy?.resolve({ session })?.mode ?? null;
      } catch {
        // A navigation label can show unknown when the current policy cannot be read.
      }
      sessions.push({ id: session.id, cwd, sandboxMode, running: agent.status !== 'idle' });
    }
    return sessions;
  };

  route(ROUTES.state, async (req, res) => {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    const params = new URL(String(req.url), 'http://localhost').searchParams;
    const includeArchived = params.get('archived') === '1';
    controller.noteClientActivity?.(
      params.get('source') ?? undefined,
      params.get('locale') ?? undefined,
      params.get('localeRaw') ?? undefined,
    );
    const summary = params.get('summary') === '1' && typeof manager.summarize === 'function';
    const worktrees = summary
      ? await manager.summarize({ includeArchived, refreshGit: params.get('source') !== 'chip' })
      : await manager.list({ includeArchived });
    const repositories = await manager.repositories();
    const sessions = liveSessions();
    const probeRepository = repositories[0]?.repositoryRoot ?? sessions[0]?.cwd ?? null;
    let rootCheck = null;
    try {
      rootCheck = probeRepository === null ? null : await manager.checkRoot({ sessionId: sessions[0]?.id, repositoryRoot: probeRepository });
    } catch {
      rootCheck = null;
    }
    sendJson(res, 200, {
      ok: true,
      serviceState:'Ready',
      config: controller.config,
      configWritable: controller.writable,
      sessions,
      repositories,
      rootCheck,
      worktrees: worktrees.map(view),
      serverTime: new Date().toISOString(),
    });
  });

  route(ROUTES.create, async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    const body = await readBody(req);
    if (body === null) {
      sendJson(res, 400, { ok: false, error: 'request body must be a JSON object' });
      return;
    }
    const result = await manager.create({
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      repositoryRoot: typeof body.repositoryRoot === 'string' ? body.repositoryRoot : undefined,
      name: typeof body.name === 'string' ? body.name : undefined,
      revision: typeof body.revision === 'string' ? body.revision : undefined,
      mode: body.mode === 'branch' ? 'branch' : body.mode === 'detached' ? 'detached' : undefined,
      branch: typeof body.branch === 'string' ? body.branch : undefined,
      includeLocalChanges: body.includeLocalChanges === true ? true : body.includeLocalChanges === false ? false : undefined,
      includeUntracked: body.includeUntracked === true,
      includeSecrets: body.includeSecrets === true,
      enter: false,
      bind: false,
      independentSession:true,
      new: body.new === true,
      requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
    });
    sendJson(res, 200, {
      ok: true,
      reused: result.reused === true,
      state:'WorkspaceCreated',sessionEstablished:false,sandboxVerified:false,navigationRequested:false,
      entered: result.entered === true,
      enterBlocked: result.enterBlocked ?? null,
      worktree: view(result.worktree),
      steps: result.steps,
    });
  });

  route(ROUTES.action, async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    const body = await readBody(req);
    if (body === null || typeof body.action !== 'string') {
      sendJson(res, 400, { ok: false, error: 'request body must be a JSON object with a string action' });
      return;
    }
    const id = typeof body.id === 'string' ? body.id : undefined;
    const sessionId = typeof body.sessionId === 'string' && body.sessionId.length > 0 ? body.sessionId : undefined;
    const result = await dispatch(body.action, id, sessionId, body);
    sendJson(res, 200, result);
  });

  route(ROUTES.config, async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    const body = await readBody(req);
    if (body === null) {
      sendJson(res, 400, { ok: false, error: 'request body must be a JSON object' });
      return;
    }
    const saved = await controller.updateConfig(body);
    sendJson(res, 200, { ok: true, config: saved });
  });

  route(ROUTES.diff, async (req, res) => {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    const url = new URL(String(req.url), 'http://localhost');
    const id = url.searchParams.get('id');
    if (id === null) {
      sendJson(res, 400, { ok: false, error: 'id is required' });
      return;
    }
    const file = url.searchParams.get('file') ?? undefined;
    const result = await manager.diff(id, file ?? undefined, { preview: true });
    sendJson(res, 200, { ok: true, ...result });
  });

  route(ROUTES.history, async (req, res) => {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    const url = new URL(String(req.url), 'http://localhost');
    const id = url.searchParams.get('id');
    if (id === null) {
      sendJson(res, 400, { ok: false, error: 'id is required' });
      return;
    }
    const limit = Number(url.searchParams.get('limit') ?? '20');
    sendJson(res, 200, { ok: true, commits: await manager.history(id, { limit }) });
  });

  /** Map one panel action onto a manager call. */
  async function dispatch(action, id, sessionId, body) {
    switch (action) {
      case 'enter': {
        const result = await manager.enter({ id, sessionId });
        return {...result,worktree: view(await manager.status(id, { sessionId })) };
      }
      case 'enterLocal': {
        const result = await manager.enterLocal({ sessionId, id, repositoryRoot: typeof body.repositoryRoot === 'string' ? body.repositoryRoot : undefined });
        return result;
      }
      case 'branch': {
        const result = await manager.createBranch(id, body.name, { sessionId });
        return {...result,worktree: view(await manager.status(id, { sessionId })) };
      }
      case 'handoffToLocal': {
        const result = await manager.handoffToLocal(id, { sessionId, enter: body.enter !== false });
        const payload = { ...result };
        payload.worktree = result.worktree === undefined ? null : view(await manager.status(id, { sessionId }));
        return payload;
      }
      case 'handoffToWorktree': {
        const result = await manager.handoffToWorktree({ sessionId });
        return {...result,worktree:view(result.worktree)};
      }
      case 'snapshot': {
        const result = await manager.snapshot(id);
        return { ok: true, directory: result.directory, manifest: result.manifest, verified: result.verified };
      }
      case 'restore': {
        const result = await manager.restore(id);
        return { ok: true, worktree: view(result.worktree), restoredFrom: result.restoredFrom };
      }
      case 'remove': {
        const result = await manager.requestRemoval(id);
        return result;
      }
      case 'bind': {
        const result = await manager.bindWorkspace(id, { sessionId: body.sessionId, workspaceId: body.workspaceId });
        return result;
      }
      case 'validateEnvironment': return manager.validateEnvironment(id,{sessionId,target:body.target});
      case 'pin': {
        const result = await manager.pin(id, body.pinned !== false, { sessionId });
        return { ok: true, worktree: view(result.worktree) };
      }
      case 'archive': {
        const result = await manager.archive(id, body.archived !== false);
        return {...result,worktree:result.worktree?view(result.worktree):null};
      }
      case 'cleanup': {
        return manager.cleanup({ sessionId,force:true });
      }
      case 'status': {
        return { ok: true, worktree: view(await manager.status(id, { sessionId })) };
      }
      case 'allocate': {
        const result = await manager.allocateAgentWorkspace({ sessionId, task: body.task, name: body.name });
        return { ok: true, worktree: view(result.worktree), allocated: result.allocated, cap: result.cap };
      }
      default:
        return { ok: false, error: `unknown action: ${String(action)}` };
    }
  }

  return dispose;
}

/** A real Cordis dependency fiber owns routes for exactly one Router lifetime.
 * Connection is resolved at request time: reconnects return 503, never bypass
 * its trust fence and never leave duplicate or permanently missing routes. */
export function installHttpRoutes(ctx, manager, controller) {
  return ctx.inject(['webServer'], function worktreeHttpRoutes(webCtx) {
    try {
      const server=webCtx.get('webServer');
      const dispose=registerRoutes(webCtx,{webServer:server,getConnection:()=>webCtx.get('connection')},manager,controller);
      webCtx.effect(()=>()=>{dispose();controller.noteHttpState?.({state:'Unavailable',error:'HTTP router scope stopped'});},'worktree-manager: HTTP scope');
      controller.noteHttpState?.(webCtx.get('connection') ? (controller.getServiceState?.()??{state:'Ready'}) : {state:'Unavailable',error:'connection service is unavailable'});
    } catch(error){
      controller.noteHttpState?.({state:'Failed',error:String(error?.message??error)});
      console.error('[worktree-manager] HTTP route initialization failed:',error);
      throw error;
    }
  });
}
