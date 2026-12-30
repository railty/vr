import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');
const lobbyDir = join(rootDir, 'lobby');
const outDir = join(rootDir, 'site-dist');
const shouldInstall = process.argv.includes('--install');

const manifestPath = join(lobbyDir, 'rooms.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const rooms = manifest.rooms ?? [];

console.log(`Building VR Arcade (${rooms.length} rooms) -> site-dist/`);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// Copy lobby files to the root of site-dist/
cpSync(lobbyDir, outDir, { recursive: true });

for (const room of rooms) {
  const roomDir = join(rootDir, room.id);
  const roomDist = join(roomDir, 'dist');

  if (!existsSync(roomDir)) {
    throw new Error(`Room directory not found: ${roomDir}`);
  }

  console.log(`\n=== [${room.id}] ${room.title} ===`);
  if (shouldInstall || !existsSync(join(roomDir, 'node_modules'))) {
    const installCmd = existsSync(join(roomDir, 'package-lock.json'))
      ? 'npm ci --no-audit --no-fund'
      : 'npm install --no-audit --no-fund';
    console.log(`Installing dependencies (${installCmd})...`);
    execSync(installCmd, { cwd: roomDir, stdio: 'inherit' });
  }

  console.log(`Building ${room.id}...`);
  execSync('npm run build', { cwd: roomDir, stdio: 'inherit' });

  if (!existsSync(roomDist)) {
    throw new Error(`Expected build output not found: ${roomDist}`);
  }

  const targetDir = join(outDir, room.id);
  cpSync(roomDist, targetDir, { recursive: true });
  console.log(`Copied ${room.id}/dist -> site-dist/${room.id}/`);
}

console.log('\nDone! Combined output is ready in site-dist/');
