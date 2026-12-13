import fs from 'node:fs';
import path from 'node:path';
import { homeDir } from '../shared/home.ts';
import { APPS, type App } from './apps.ts';

export interface AppConfig { bin: string; profileRoot: string; port: number }
export type GeckoConfig = Partial<Record<App, AppConfig>>;

export const configPath = () => path.join(homeDir(), 'gecko.json');

export function readConfig(): GeckoConfig {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch { return {}; }
}

export function writeConfig(cfg: GeckoConfig): void {
  fs.mkdirSync(homeDir(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(configPath(), 0o600); // writeFile keeps the mode of an existing file
}

export const portFor = (app: App, cfg: GeckoConfig = readConfig()) => cfg[app]?.port ?? APPS[app].port;
