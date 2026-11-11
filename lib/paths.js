/**
 * Identifier, path-template and containment helpers.
 *
 * Managed checkouts always live at `<root>/<repositoryId>/<worktreeId>`, so the
 * on-disk name stays stable and machine-generated while the user-facing display
 * name stays free-form. No user input ever reaches a path unnormalized.
 */

import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';

/** The live Harness user-data root. */
export function dshHome() {
  const configured = process.env.DSH_HOME;
  return configured !== undefined && configured.length > 0 ? path.resolve(configured) : path.join(homedir(), '.dsh');
}

/** One path segment: no separators, no dot segments, no control characters. */
export function slug(value, fallback = 'worktree') {
  const cleaned = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .replace(/[-.]+$/, '')
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : fallback;
}

/** Stable repository identity: readable name plus a hash of the canonical root. */
export function repositoryId(repositoryRoot, commonDirectory = repositoryRoot) {
  const identity = path.resolve(commonDirectory);
  const digest = createHash('sha256').update(process.platform === 'win32' ? identity.toLowerCase() : identity).digest('hex').slice(0, 12);
  return `${slug(path.basename(path.resolve(repositoryRoot)), 'repo')}-${digest}`;
}

/** Stable, collision-resistant worktree id, independent of the display name. */
export function newWorktreeId(displayName) {
  const stamp = Date.now().toString(36);
  const suffix = randomBytes(3).toString('hex');
  return `${slug(displayName, 'wt')}-${stamp}-${suffix}`;
}

/** A short human-facing commit label. */
export function shortSha(sha) {
  return typeof sha === 'string' && sha.length >= 7 ? sha.slice(0, 7) : String(sha ?? '');
}

/** Whether `candidate` is `root` itself or strictly inside it, after normalization. */
export function isInside(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Expand the configured root template for one repository. */
export function expandRootTemplate(template, facts) {
  const expanded = String(template ?? '{repo}/.worktrees')
    .replace(/\{repo\}/g, facts.repoRoot ?? '')
    .replace(/\{workspace\}/g, facts.workspaceRoot ?? '')
    .replace(/\{repoName\}/g, slug(path.basename(facts.repoRoot ?? ''), 'repo'))
    .replace(/\{home\}/g, dshHome());
  return path.resolve(expanded);
}

/**
 * Translate one `.worktreeinclude` pattern into an anchored matcher.
 *
 * Supported syntax is deliberately small and testable: `*` matches inside one
 * path segment, `**` matches across segments, `?` matches one character, a
 * leading `/` anchors to the repository root, a trailing `/` matches a whole
 * directory, and a pattern without `/` matches at any depth.
 */
export function patternToRegExp(pattern) {
  let source = String(pattern).trim();
  if (source.length === 0 || source.startsWith('#')) return null;
  const anchored = source.startsWith('/');
  if (anchored) source = source.slice(1);
  const directory = source.endsWith('/');
  if (directory) source = source.slice(0, -1);
  let compiled = '';
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '*') {
      if (source[index + 1] === '*') {
        index += 1;
        if (source[index + 1] === '/') {
          index += 1;
          compiled += '(?:[^/]+/)*';
        } else {
          compiled += '.*';
        }
      } else {
        compiled += '[^/]*';
      }
    } else if (character === '?') {
      compiled += '[^/]';
    } else {
      compiled += character.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  const anyDepth = anchored || source.includes('/') ? '' : '(?:.*/)?';
  const tail = directory ? '(?:/.*)?' : '';
  return new RegExp(`^${anyDepth}${compiled}${tail}$`);
}

/** Whether a repository-relative POSIX path matches any include pattern. */
export function matchesAny(patterns, relativePath) {
  const normalized = String(relativePath).replace(/\\/g, '/');
  return patterns.some((pattern) => {
    const matcher = patternToRegExp(pattern);
    if (matcher === null) return false;
    if (matcher.test(normalized)) return true;
    return normalized.split('/').some((_, index, parts) => matcher.test(parts.slice(0, index + 1).join('/')));
  });
}

/** File names that commonly hold credentials; copying them needs explicit consent. */
const SECRET_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /(^|\/)\.envrc$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.|$)/i,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /(^|\/)(credentials|secrets?|\.netrc|\.npmrc|\.pgpass|\.git-credentials)(\.|$)/i,
];

/** Whether a relative path looks like it carries credentials. */
export function looksSecret(relativePath) {
  const normalized = String(relativePath).replace(/\\/g, '/');
  return SECRET_PATTERNS.some((pattern) => pattern.test(normalized));
}
