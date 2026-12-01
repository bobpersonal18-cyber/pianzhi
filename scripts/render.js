// 命令行出图：node scripts/render.js spec.json 输出目录 [--pdf]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { render, renderPdf, close } from '../server/render.js';

const args = process.argv.slice(2);
const pdf = args.includes('--pdf');
const [specFile, outDir = 'out'] = args.filter((a) => a !== '--pdf');
const spec = JSON.parse(await readFile(specFile, 'utf8'));
const name = path.basename(specFile, '.json');
await mkdir(outDir, { recursive: true });
if (pdf) {
  await writeFile(path.join(outDir, `${name}.pdf`), await renderPdf(spec));
  console.log(`${name}: PDF`);
} else {
  const pngs = await render(spec);
  for (const [i, png] of pngs.entries()) await writeFile(path.join(outDir, `${name}-${i + 1}.png`), png);
  console.log(`${name}: ${pngs.length} 张`);
}
await close();
