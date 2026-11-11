/**
 * Git and child-process plumbing for the Worktree Manager.
 *
 * Every command is an argv array passed to `ctx.subprocess` (never a shell
 * string), is bounded in time and output size, and is confined by the calling
 * Session's own sandbox policy unless that policy is `danger-full-access`.
 */

/** Remove inherited Git selectors so a command cannot be redirected to another repository. */
const GIT_ENV_SCRUB = Object.fromEntries([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_CEILING_DIRECTORIES',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_GRAFT_FILE',
  'GIT_REPLACE_REF_BASE',
  'GIT_ATTR_SOURCE',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_NOSYSTEM',
  'GIT_EXEC_PATH',
  'GIT_EXTERNAL_DIFF',
  'GIT_DIFF_OPTS',
  'GIT_PAGER',
].map((key) => [key, undefined]));

const GIT_CONFIG_ARGS = [
  '--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
  '-c', 'core.longpaths=true', '-c', 'commit.gpgsign=false',
  '-c', 'tag.gpgsign=false', '-c', 'core.pager=cat', '-c', 'diff.external=',
  '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
];

function gitEnvironment(extra = {}) {
  // Windows environment names are case-insensitive. Remove dynamic config
  // slots as well as selectors, then install only this adapter's overrides.
  const ambient = Object.fromEntries(Object.keys(process.env)
    .filter((key) => key.toUpperCase() in GIT_ENV_SCRUB || /^GIT_CONFIG_(KEY|VALUE)_\d+$/i.test(key))
    .map((key) => [key, undefined]));
  return { ...ambient, ...GIT_ENV_SCRUB, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_LITERAL_PATHSPECS: '1', ...extra };
}

/** A command that exited with a status the caller did not allow. */
export class CommandError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'CommandError';
    Object.assign(this, details);
  }
}

/** Combine several abort signals into one, tolerating older runtimes. */
export function combineSignals(signals) {
  const list = signals.filter((signal) => signal !== undefined && signal !== null);
  if (list.length === 0) return undefined;
  if (list.length === 1) return list[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(list);
  const controller = new AbortController();
  for (const signal of list) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

/** One time-bounded abort scope; call `dispose()` in a `finally`. */
function deadline(parent, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`command timed out after ${timeoutMs}ms`)), timeoutMs);
  timer.unref?.();
  const onAbort = () => controller.abort(parent.reason);
  if (parent !== undefined) {
    if (parent.aborted) onAbort();
    else parent.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Run one bounded command with no shell, under the caller's file policy.
 * @param runtime - `{ ctx, config, policy }` from the calling Session.
 * @param cwd - absolute working directory.
 * @param argv - executable name followed by literal arguments.
 * @param options - exit codes to accept, extra environment, timeout override.
 * @returns complete stdout text and the exit code.
 */
export async function runCommand(runtime, cwd, argv, options = {}) {
  const { ctx, config } = runtime;
  const policy = options.policy ?? runtime.policy;
  const allowed = options.allowedExitCodes ?? [0];
  const timeoutMs = options.timeoutMs ?? config.timeoutMs;
  const maxOutputBytes = config.maxOutputBytes;
  const scope = deadline(options.signal, timeoutMs);
  try {
    scope.signal.throwIfAborted();
    const resolved = await ctx.subprocess.resolveExecutable(argv[0], undefined, scope.signal);
    const command = [resolved, ...argv.slice(1)];
    const wrapped = policy !== undefined && policy.mode !== 'danger-full-access'
      ? (await ctx.sandbox.confine(command, { ...policy }, scope.signal)).argv
      : command;
    scope.signal.throwIfAborted();
    const child = ctx.subprocess.spawn({
      argv: wrapped,
      cwd,
      env: {
        ...gitEnvironment(),
        GIT_TERMINAL_PROMPT: '0',
        GIT_LFS_SKIP_SMUDGE: '1',
        GIT_NO_LAZY_FETCH: '1',
        ...options.env,
      },
      signal: scope.signal,
      graceMs: config.graceMs,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: maxOutputBytes },
        stderr: { maxBytes: maxOutputBytes },
      },
    });
    try {
      const outcome = await child.done;
      const captured = child.collected;
      const stdout = captured.stdout.readFrom(0);
      const stderr = captured.stderr.readFrom(0);
      if (outcome.exitCode === null || !allowed.includes(outcome.exitCode)) {
        throw new CommandError(
          `${argv[0]} ${argv.slice(1, 3).join(' ')} failed (${outcome.signal ?? outcome.exitCode}): ${stderr.text.trim() || 'no output'}`,
          { argv, exitCode: outcome.exitCode, signal: outcome.signal, stderr: stderr.text, stdout: stdout.text },
        );
      }
      if (stdout.lossy) throw new CommandError(`${argv[0]} ${argv.slice(1, 2).join(' ')} output exceeded ${maxOutputBytes} bytes`, { argv });
      return { stdout: stdout.text, stderr: stderr.text, exitCode: outcome.exitCode };
    } finally {
      child.terminate();
      await child.waitForExit();
    }
  } finally {
    scope.dispose();
  }
}

/** Single policy for all Git entry points, including Host maintenance. */
export async function git(runtime, cwd, args, options = {}) {
  const executable = runtime.config.gitCommand;
  const target = runtime.gitIdentity;
  const selectors = target ? [`--git-dir=${target.gitDirectory}`, `--work-tree=${target.worktreePath}`] : [];
  const invoke = (command, env, overrides = {}) => runCommand(runtime, cwd, [executable, ...GIT_CONFIG_ARGS, ...selectors, ...command], {
    ...options, ...overrides,
    env: gitEnvironment({ ...env, ...(target ? { GIT_COMMON_DIR: target.commonDirectory, GIT_INDEX_FILE: `${target.gitDirectory}/index` } : {}) }),
  });
  // config itself cannot start a filter. A failed read is an error, never an
  // empty driver list. Inspect config/includes with the same pinned target.
  const configured = await invoke(['config', '--null', '--name-only', '--get-regexp', '^filter\\.'], { GIT_CONFIG_COUNT: '0' }, { allowedExitCodes: [0, 1] });
  const drivers = new Set();
  for (const key of configured.stdout.split('\0')) {
    const split = key.lastIndexOf('.');
    if (split > 7 && ['clean', 'smudge', 'process', 'required'].includes(key.slice(split + 1))) drivers.add(key.slice(7, split));
  }
  const env = { GIT_CONFIG_COUNT: String(drivers.size * 4) };
  let index = 0;
  for (const driver of drivers) for (const attribute of ['clean', 'smudge', 'process', 'required']) {
    env[`GIT_CONFIG_KEY_${index}`] = `filter.${driver}.${attribute}`;
    env[`GIT_CONFIG_VALUE_${index++}`] = attribute === 'required' ? 'false' : '';
  }
  const command = args[0] === 'diff' ? [args[0], '--no-textconv', '--no-ext-diff', ...args.slice(1)] : args;
  return invoke(command, env);
}

/** Git returning the first output line trimmed. */
export async function gitLine(runtime, cwd, args, options = {}) {
  const result = await git(runtime, cwd, args, options);
  return result.stdout.split(/\r?\n/, 1)[0].trim();
}

/** Run one Node child program with literal argv under the same confinement. */
export function runNode(runtime, cwd, source, argv, options = {}) {
  const invocation=nodeInvocation(runtime);
  return runCommand(runtime, cwd, [invocation.command, '--input-type=module', '-e', source, ...argv], {...options,env:{...options.env,...invocation.env}});
}

/** Desktop's PATH begins with a node.cmd shim. A confined runner needs an
 * executable image, so use the already-running Electron Node host directly. */
export function nodeInvocation(runtime,host={execPath:process.execPath,electron:process.versions.electron}) {
  return runtime.config.nodeCommand==='node'&&host.electron
    ? {command:host.execPath,env:{ELECTRON_RUN_AS_NODE:'1'}}
    : {command:runtime.config.nodeCommand,env:{}};
}
