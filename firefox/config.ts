import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APPS, type App } from './apps.ts';

export interface AppConfig { bin: string; profileRoot: string; port: number }
export type GeckoConfig = Partial<Record<App, AppConfig>>;

const home = () => process.env.DOANYTHING_HOME || path.join(os.homedir(), '.doanything');
export const configPath = () => path.join(home(), 'gecko.json');

export function readConfig(): GeckoConfig {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch { return {}; }
}

export function writeConfig(cfg: GeckoConfig): void {
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(configPath(), 0o600); // writeFile keeps the mode of an existing file
}

export const portFor = (app: App, cfg: GeckoConfig = readConfig()) => cfg[app]?.port ?? APPS[app].port;
