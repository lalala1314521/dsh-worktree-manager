/** Physical Git identity, independent of a Session's current directory. */
import { realpath, readFile } from 'node:fs/promises';
import path from 'node:path';
import { gitLine, git } from './git.js';

export async function canonicalPath(value) {
  const resolved = path.normalize(await realpath(path.resolve(value)));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function sameIdentity(left, right) {
  return left?.version === 1 && right?.version === 1
    && ['worktreePath', 'commonDirectory', 'gitDirectory'].every((key) => left[key] === right[key]);
}

/** Read from both the Local anchor and checkout, and check Git's reverse link. */
export async function readIdentity(runtime, entry, signal) {
  const local = await canonicalPath(entry.repositoryRoot);
  const worktreePath = await canonicalPath(entry.worktreePath);
  if (local === worktreePath) throw new Error('managed checkout cannot be the Local checkout');
  const resolveGitPath = async (cwd, args) => canonicalPath(await gitLine(runtime, cwd, ['rev-parse', '--path-format=absolute', ...args], { signal }));
  const commonDirectory = await resolveGitPath(local, ['--git-common-dir']);
  const actualCommon = await resolveGitPath(worktreePath, ['--git-common-dir']);
  const gitDirectory = await resolveGitPath(worktreePath, ['--absolute-git-dir']);
  const top = await resolveGitPath(worktreePath, ['--show-toplevel']);
  if (top !== worktreePath || actualCommon !== commonDirectory) throw new Error('checkout and Local have different Git identities');
  if (await canonicalPath(path.dirname(gitDirectory)) !== await canonicalPath(path.join(commonDirectory, 'worktrees'))) throw new Error('not a linked worktree Git directory');
  const reverse = (await readFile(path.join(gitDirectory, 'gitdir'), 'utf8')).trim();
  if (await canonicalPath(path.resolve(gitDirectory, reverse)) !== await canonicalPath(path.join(worktreePath, '.git'))) throw new Error('Git reverse worktree link does not match checkout');
  const output = (await git(runtime, local, ['worktree', 'list', '--porcelain', '-z'], { signal })).stdout;
  let registered = false;
  for (const token of output.split('\0')) if (token.startsWith('worktree ')) {
    if (await canonicalPath(token.slice(9)).catch(() => null) === worktreePath) registered = true;
  }
  if (!registered) throw new Error('checkout is not registered in the Local repository');
  return { version: 1, worktreePath, commonDirectory, gitDirectory };
}
