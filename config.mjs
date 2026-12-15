import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('.', import.meta.url));
export const data = resolve(process.env.DASHBOARD_DATA || root + 'data');
export const codexHome = resolve(process.env.CODEX_HOME || homedir() + '/.codex');
export const zone = 'Asia/Shanghai';
export const port = Number(process.env.PORT || 18893);
export const stateFile = data + '/usage.sqlite';
export const hour = 3600;
export const day = 24 * hour;
