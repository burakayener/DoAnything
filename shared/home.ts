import os from 'node:os';
import path from 'node:path';

// DoAnything's data directory under a user's home.
export const dataDirIn = (home: string, platform: NodeJS.Platform = process.platform) =>
  (platform === 'win32' ? path.win32 : path.posix).join(home, '.doanything');
// The one in use; DOANYTHING_HOME moves it (tests, --home installs).
export const homeDir = () => process.env.DOANYTHING_HOME || dataDirIn(os.homedir());
