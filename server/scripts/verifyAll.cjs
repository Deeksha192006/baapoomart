/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const serverDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(serverDir, '..');
const clientSrcDir = path.join(rootDir, 'client', 'src');
const serverSrcDir = path.join(serverDir, 'src');

function walk(dir, filterFn, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, filterFn, out);
    else if (filterFn(full)) out.push(full);
  }
  return out;
}

let failures = 0;

// 1. Check syntax of every server JS file
console.log('1) Checking backend JavaScript syntax...');
const serverJsFiles = walk(serverSrcDir, (f) => f.endsWith('.js'));
for (const file of serverJsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    failures++;
    console.error(`  [FAIL] Syntax error in ${path.relative(rootDir, file)}:\n${err.stderr?.toString()}`);
  }
}
console.log(`  Checked ${serverJsFiles.length} server files.`);

// 2. Check every client service call matches an exported method
console.log('2) Checking client service methods...');
const serviceDir = path.join(clientSrcDir, 'services');
const serviceFiles = fs.readdirSync(serviceDir).filter((f) => f.endsWith('.js') && f !== 'api.js');
const serviceMethods = {};

for (const file of serviceFiles) {
  const src = fs.readFileSync(path.join(serviceDir, file), 'utf8');
  const name = file.replace('.js', '');
  const methods = new Set();
  for (const m of src.matchAll(/(?:^\s*|\b)([A-Za-z0-9_]+)\s*:\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>/gm)) {
    methods.add(m[1]);
  }
  for (const m of src.matchAll(/(?:^\s*)(?:async\s+)?([A-Za-z0-9_]+)\s*\([^)]*\)\s*\{/gm)) {
    methods.add(m[1]);
  }
  for (const m of src.matchAll(/export\s+(?:const|function|async\s+function)\s+([A-Za-z0-9_]+)/g)) {
    methods.add(m[1]);
  }
  serviceMethods[name] = methods;
}

const clientFiles = walk(clientSrcDir, (f) => /\.(js|jsx)$/.test(f));
for (const file of clientFiles) {
  const src = fs.readFileSync(file, 'utf8');
  for (const svcName of Object.keys(serviceMethods)) {
    const re = new RegExp(`\\b${svcName}\\.([A-Za-z0-9_]+)\\s*\\(`, 'g');
    for (const m of src.matchAll(re)) {
      if (!serviceMethods[svcName].has(m[1])) {
        failures++;
        console.error(`  [FAIL] Missing service method ${svcName}.${m[1]} in ${path.relative(rootDir, file)}`);
      }
    }
  }
}

// 3. Collect all backend Express routes (including router.route & nested router.use)
console.log('3) Checking client API paths against backend routes...');
const routesDir = path.join(serverSrcDir, 'routes');
const backendEndpoints = new Set();

function collectRouterEndpoints(filePath, prefix) {
  if (!fs.existsSync(filePath)) return;
  const src = fs.readFileSync(filePath, 'utf8');
  const imports = {};
  for (const m of src.matchAll(/import\s+(\w+)\s+from\s+'([^']+)'/g)) {
    imports[m[1]] = path.resolve(path.dirname(filePath), m[2]);
  }

  // Nested router.use('/sub', subRouter) or router.use('/sub', mw(...), subRouter)
  for (const m of src.matchAll(/router\.use\(\s*'([^']+)'\s*,([^;]+)\)\s*;/g)) {
    const subPrefix = `${prefix}${m[1] === '/' ? '' : m[1]}`;
    const args = m[2].split(',').map((s) => s.trim());
    const lastArg = args[args.length - 1];
    if (imports[lastArg]) {
      collectRouterEndpoints(imports[lastArg], subPrefix);
    }
  }

  // Direct router.get/post/put/patch/delete
  for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) {
    const method = m[1].toUpperCase();
    const sub = m[2] === '/' ? '' : m[2];
    backendEndpoints.add(`${method} ${prefix}${sub}`);
  }

  // Chained router.route('/path') ... .get(...) .post(...)
  for (const m of src.matchAll(/router\.route\(\s*'([^']+)'\s*\)([\s\S]*?);/g)) {
    const sub = m[1] === '/' ? '' : m[1];
    const chain = m[2];
    for (const hm of chain.matchAll(/\.(get|post|put|patch|delete)\s*\(/g)) {
      backendEndpoints.add(`${hm[1].toUpperCase()} ${prefix}${sub}`);
    }
  }
}

collectRouterEndpoints(path.join(routesDir, 'index.js'), '');

function matchBackendRoute(method, url) {
  const cleanUrl = url.split('?')[0].replace(/\/$/, '') || '/';
  const uParts = cleanUrl.split('/').filter(Boolean);
  for (const ep of backendEndpoints) {
    const [m, pattern] = ep.split(' ');
    if (m !== method) continue;
    const pParts = pattern.replace(/\/$/, '').split('/').filter(Boolean);
    if (pParts.length !== uParts.length) continue;
    if (pParts.every((p, i) => p.startsWith(':') || uParts[i] === ':param' || p === uParts[i])) {
      return true;
    }
  }
  return false;
}

for (const file of clientFiles) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/\bapi\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2/g)) {
    const method = m[1].toUpperCase();
    const url = m[3].replace(/\$\{[^}]+\}/g, ':param');
    if (!url.startsWith('/')) continue;
    if (!matchBackendRoute(method, url)) {
      failures++;
      console.error(`  [FAIL] Unmatched API endpoint ${method} ${m[3]} in ${path.relative(rootDir, file)}`);
    }
  }
}

// 4. Check navigation links match AppRoutes
console.log('4) Checking sidebar navigation paths against AppRoutes...');
const navSrc = fs.readFileSync(path.join(clientSrcDir, 'config', 'navigation.js'), 'utf8');
const routesSrc = fs.readFileSync(path.join(clientSrcDir, 'routes', 'AppRoutes.jsx'), 'utf8');
const routeSet = new Set([...routesSrc.matchAll(/path="([^"]+)"/g)].map((m) => m[1]));

for (const m of navSrc.matchAll(/path:\s*'([^']+)'/g)) {
  const full = m[1].split('?')[0];
  const parts = full.split('/').filter(Boolean);
  const sub = parts.slice(1).join('/');
  const ok =
    routesSrc.includes(`path="${full}"`) ||
    routesSrc.includes(`path="${sub}"`) ||
    routeSet.has(sub) ||
    routeSet.has(full.slice(1));
  if (!ok) {
    failures++;
    console.error(`  [FAIL] Navigation path ${full} is missing from AppRoutes.jsx`);
  }
}

if (failures > 0) {
  console.error(`\nVerification FAILED with ${failures} issue(s).`);
  process.exit(1);
}

console.log(`\nVerification PASSED: ${serverJsFiles.length} server files, ${backendEndpoints.size} API routes, all client services & routes verified.`);
