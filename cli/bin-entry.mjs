import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCliMain } from './bulk.mjs';

const realSelf = fs.realpathSync(fileURLToPath(import.meta.url));
const installRoot = path.resolve(path.dirname(realSelf), '..', '..');
if (!process.env.BULK_HOME) {
  process.env.BULK_HOME = installRoot;
}

runCliMain().catch((err) => {
  console.error(`执行异常：${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
