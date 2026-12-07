// Copies the production web build into the HarmonyOS project so DevEco Studio can package it.
import { cpSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const target = join(root, 'harmonyos', 'entry', 'src', 'main', 'resources', 'rawfile', 'web');

if (!existsSync(dist)) {
  console.error('Run "npm run build" first.');
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(dist, target, { recursive: true });
console.log(`Codexus Pixel web build copied to ${target}`);
