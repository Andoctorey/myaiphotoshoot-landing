import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const homepage = await readFile(new URL('../out/index.html', import.meta.url));
const compressed = gzipSync(homepage, { level: 9 });
await writeFile(new URL('../out/landing-homepage.html.gz', import.meta.url), compressed);
console.log(`Precompressed Landing homepage (${homepage.length} to ${compressed.length} bytes)`);
