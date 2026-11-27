import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ENGINE_DIR = join(process.cwd(), 'src', 'engine');

const FORBIDDEN_PATTERNS = [
  { name: 'window', regex: /\bwindow\b/ },
  { name: 'document', regex: /\bdocument\b/ },
  { name: 'localStorage', regex: /\blocalStorage\b/ },
  { name: 'sessionStorage', regex: /\bsessionStorage\b/ },
  { name: 'navigator', regex: /\bnavigator\b/ },
  { name: 'Math.random', regex: /\bMath\.random\b/ },
  { name: 'Date.now', regex: /\bDate\.now\b/ },
  { name: 'new Date', regex: /\bnew\s+Date\b/ },
  { name: 'performance.now', regex: /\bperformance\.now\b/ },
  { name: 'crypto', regex: /\bcrypto\b/ },
];

const IMPORT_REGEX = /(?:import|export)\s+(?:[^'"]*from\s+)?['"]([^'"]+)['"]/g;

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

function collectTsFiles(dir) {
  const entries = readdirSync(dir);
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

const files = collectTsFiles(ENGINE_DIR);
const violations = [];

for (const filePath of files) {
  const relPath = relative(process.cwd(), filePath);
  const raw = readFileSync(filePath, 'utf8');
  const code = stripComments(raw);

  for (const { name, regex } of FORBIDDEN_PATTERNS) {
    if (regex.test(code)) {
      violations.push(`${relPath}: forbidden reference to "${name}"`);
    }
  }

  let match;
  IMPORT_REGEX.lastIndex = 0;
  while ((match = IMPORT_REGEX.exec(code)) !== null) {
    const specifier = match[1];
    if (!specifier.startsWith('./') || specifier.includes('..')) {
      violations.push(`${relPath}: forbidden import "${specifier}" (only ./ within src/engine/ is allowed)`);
    }
  }
}

if (violations.length > 0) {
  console.error('Engine purity check failed:\n' + violations.map((v) => `  - ${v}`).join('\n'));
  process.exit(1);
}

console.log(`Engine purity check passed (${files.length} files scanned).`);
