import fs from 'node:fs';
import path from 'node:path';

export const WORKSPACE_ROOT = path.resolve(process.cwd());
export const SANDBOX_WORK_DIR = path.resolve(WORKSPACE_ROOT, 'workspace');

export function ensureWorkspaceDir(): string {
  if (!fs.existsSync(SANDBOX_WORK_DIR)) {
    fs.mkdirSync(SANDBOX_WORK_DIR, { recursive: true });
  }
  return SANDBOX_WORK_DIR;
}

export function resolveSafePath(inputPath: string, baseDir: string = WORKSPACE_ROOT): string {
  const cleaned = (inputPath || '.').replace(/\0/g, '');
  const resolved = path.resolve(baseDir, cleaned);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Access denied: path escapes the allowed workspace directory.');
  }
  return resolved;
}

export interface FileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
}

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.cache']);

export function listWorkspaceDirectory(relPath: string = '.'): { currentPath: string; entries: FileEntry[] } {
  const absDir = resolveSafePath(relPath, WORKSPACE_ROOT);
  const stat = fs.statSync(absDir);
  if (!stat.isDirectory()) {
    throw new Error('Target path is not a directory.');
  }

  const rawNames = fs.readdirSync(absDir);
  const entries: FileEntry[] = [];

  for (const name of rawNames) {
    if (IGNORED_DIRS.has(name)) continue;
    try {
      const childAbs = path.join(absDir, name);
      const childStat = fs.lstatSync(childAbs);
      if (childStat.isSymbolicLink()) continue;
      entries.push({
        name,
        path: path.relative(WORKSPACE_ROOT, childAbs) || '.',
        type: childStat.isDirectory() ? 'directory' : 'file',
        size: childStat.isDirectory() ? 0 : childStat.size,
        modifiedAt: childStat.mtime.toISOString(),
      });
    } catch {
      // Skip unreadable entries cleanly
    }
  }

  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    currentPath: path.relative(WORKSPACE_ROOT, absDir) || '.',
    entries,
  };
}

export function readWorkspaceFile(relPath: string, maxBytes: number = 256_000): { path: string; content: string; size: number; truncated: boolean } {
  const absFile = resolveSafePath(relPath, WORKSPACE_ROOT);
  const stat = fs.statSync(absFile);
  if (!stat.isFile()) {
    throw new Error('Target path is not a file.');
  }
  const fd = fs.openSync(absFile, 'r');
  try {
    const readLen = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(readLen);
    fs.readSync(fd, buffer, 0, readLen, 0);
    return {
      path: path.relative(WORKSPACE_ROOT, absFile),
      content: buffer.toString('utf8'),
      size: stat.size,
      truncated: stat.size > maxBytes,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function writeWorkspaceFile(relPath: string, content: string): { path: string; bytesWritten: number } {
  const absFile = resolveSafePath(relPath, WORKSPACE_ROOT);
  const parent = path.dirname(absFile);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  fs.writeFileSync(absFile, content, 'utf8');
  return {
    path: path.relative(WORKSPACE_ROOT, absFile),
    bytesWritten: Buffer.byteLength(content, 'utf8'),
  };
}

export function buildStaticProjectEvidence(relPath: string = '.'): {
  target: string;
  fileCount: number;
  languages: Record<string, number>;
  dependencies: string[];
  scripts: Record<string, string>;
  entryPoints: string[];
  routes: string[];
  notes: string[];
} {
  const targetAbs = resolveSafePath(relPath, WORKSPACE_ROOT);
  const languages: Record<string, number> = {};
  const entryPoints: string[] = [];
  const routes: string[] = [];
  let fileCount = 0;

  const extMap: Record<string, string> = {
    '.ts': 'TypeScript',
    '.tsx': 'TSX',
    '.js': 'JavaScript',
    '.jsx': 'JSX',
    '.py': 'Python',
    '.kt': 'Kotlin',
    '.kts': 'Gradle Kotlin',
    '.sh': 'Shell',
    '.json': 'JSON',
    '.css': 'CSS',
    '.html': 'HTML',
    '.xml': 'XML',
    '.md': 'Markdown',
  };

  function walk(dir: string, depth: number) {
    if (depth > 4 || fileCount > 400) return;
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (IGNORED_DIRS.has(name)) continue;
      const full = path.join(dir, name);
      try {
        const st = fs.lstatSync(full);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          walk(full, depth + 1);
        } else {
          fileCount += 1;
          const ext = path.extname(name).toLowerCase();
          const lang = extMap[ext] || ext || 'other';
          languages[lang] = (languages[lang] || 0) + 1;
          const rel = path.relative(targetAbs, full);
          if (/^(index\.html|server\.ts|src\/main\.tsx|src\/App\.tsx|app\/build\.gradle\.kts|MainActivity\.kt)$/i.test(rel) || name === 'MainActivity.kt') {
            entryPoints.push(rel);
          }
          if (['.ts', '.tsx', '.js'].includes(ext) && st.size < 120_000 && routes.length < 40) {
            const text = fs.readFileSync(full, 'utf8');
            const matches = text.match(/app\.(get|post|put|delete)\(\s*['"`]([^'"`]+)['"`]/g);
            if (matches) {
              for (const m of matches) {
                if (!routes.includes(m)) routes.push(m);
              }
            }
          }
        }
      } catch {
        // Ignore unreadable files
      }
    }
  }

  const stat = fs.statSync(targetAbs);
  if (stat.isDirectory()) {
    walk(targetAbs, 0);
  } else {
    fileCount = 1;
    const ext = path.extname(targetAbs).toLowerCase();
    languages[extMap[ext] || ext || 'other'] = 1;
    entryPoints.push(path.basename(targetAbs));
  }

  let dependencies: string[] = [];
  let scripts: Record<string, string> = {};
  const pkgPath = path.join(stat.isDirectory() ? targetAbs : path.dirname(targetAbs), 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      dependencies = Object.keys(pkg.dependencies || {});
      scripts = pkg.scripts || {};
    } catch {
      // Ignore invalid JSON
    }
  }

  return {
    target: path.relative(WORKSPACE_ROOT, targetAbs) || '.',
    fileCount,
    languages,
    dependencies,
    scripts,
    entryPoints,
    routes,
    notes: [
      'Static evidence collected locally from the workspace filesystem.',
      fileCount > 400 ? 'Scan capped at 400 files for fast response.' : 'Complete scan within depth limit 4.',
    ],
  };
}
