/**
 * Static child programs run through `ctx.subprocess` under the caller's sandbox
 * policy. They receive literal argv only, validate every destination against an
 * explicit root, and report one JSON line so a partial result is never mistaken
 * for success.
 */

/**
 * Allocate the pool root and one exclusive checkout directory.
 *
 * A newly created pool writes a self-ignoring `.gitignore` so managed checkouts
 * never appear as untracked files of the source repository.
 */
export const PREPARE_DIRECTORY = `
import fs from 'node:fs/promises';
import path from 'node:path';

async function main() {
  const [pool, destination] = process.argv.slice(1);
  if (!path.isAbsolute(pool) || !path.isAbsolute(destination)) throw new Error('absolute paths required');
  const parent = path.dirname(pool);
  await fs.mkdir(parent, { recursive: true });
  let created = false;
  try {
    await fs.mkdir(pool);
    created = true;
  } catch (error) {
    if (error.code !== 'EEXIST' || !(await fs.stat(pool)).isDirectory()) throw error;
  }
  if (created) await fs.writeFile(path.join(pool, '.gitignore'), '*\\n', { flag: 'wx' });
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.mkdir(destination);
  process.stdout.write(JSON.stringify({ ok: true, poolCreated: created }) + '\\n');
}

main().catch((error) => {
  process.stdout.write(JSON.stringify({ ok: false, error: String(error && error.message || error) }) + '\\n');
  process.exitCode = 1;
});
`;

/**
 * Apply a manifest of file operations.
 *
 * argv: `[root, manifestPath]`. The manifest is
 * `{ "mkdirs": [string], "ops": [{ "from": string, "to": string, "overwrite": boolean }] }`,
 * where every `to` must resolve inside `root`. Symbolic links are refused on
 * both sides, and a destination that already exists is never overwritten unless
 * `overwrite` is explicitly true.
 */
export const APPLY_FILE_OPS = `
import fs from 'node:fs/promises';
import path from 'node:path';

function inside(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function main() {
  const [root, manifestPath] = process.argv.slice(1);
  const resolvedRoot = path.resolve(root);
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const report = { ok: true, copied: [], skipped: [], failed: [] };

  for (const directory of manifest.mkdirs || []) {
    const target = path.resolve(directory);
    if (!inside(resolvedRoot, target)) throw new Error('mkdir outside root: ' + target);
    await fs.mkdir(target, { recursive: true });
  }

  for (const op of manifest.ops || []) {
    const from = path.resolve(op.from);
    const to = path.resolve(op.to);
    try {
      if (!inside(resolvedRoot, to)) throw new Error('destination outside worktree root');
      const sourceInfo = await fs.lstat(from);
      if (sourceInfo.isSymbolicLink()) throw new Error('symbolic link source refused');
      if (!sourceInfo.isFile()) throw new Error('not a regular file');
      const destinationInfo = await fs.lstat(to).catch(() => undefined);
      if (destinationInfo !== undefined) {
        if (destinationInfo.isSymbolicLink()) throw new Error('symbolic link destination refused');
        if (op.overwrite !== true) {
          report.skipped.push({ to: op.to, reason: 'exists' });
          continue;
        }
      }
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to, op.overwrite === true ? 0 : fs.constants.COPYFILE_EXCL);
      await fs.chmod(to, sourceInfo.mode & 0o777);
      report.copied.push({ to: op.to, bytes: sourceInfo.size });
    } catch (error) {
      report.ok = false;
      report.failed.push({ to: op.to, error: String(error && error.message || error) });
    }
  }

  process.stdout.write(JSON.stringify(report) + '\\n');
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  process.stdout.write(JSON.stringify({ ok: false, copied: [], skipped: [], failed: [{ error: String(error && error.message || error) }] }) + '\\n');
  process.exitCode = 1;
});
`;

/**
 * Remove one directory tree after proving it sits strictly inside an explicit root.
 *
 * argv: `[root, target]`. The root itself is never removable; the Host has
 * already resolved `target` from a registry record, and this check makes the
 * child refuse anything the Host did not mean to delete.
 */
export const REMOVE_DIRECTORY = `
import fs from 'node:fs/promises';
import path from 'node:path';

async function main() {
  const [root, target] = process.argv.slice(1);
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('refusing to remove outside root');
  if (path.basename(resolvedTarget).startsWith('.')) throw new Error('refusing to remove a hidden directory');
  await fs.rm(resolvedTarget, { recursive: true, force: false, maxRetries: 2 });
  process.stdout.write(JSON.stringify({ ok: true }) + '\\n');
}

main().catch((error) => {
  process.stdout.write(JSON.stringify({ ok: false, error: String(error && error.message || error) }) + '\\n');
  process.exitCode = 1;
});
`;
