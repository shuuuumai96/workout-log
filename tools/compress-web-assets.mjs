import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';

const assetsDir = 'dist/assets';
const compressions = [
  ['br', promisify(brotliCompress)],
  ['gz', promisify(gzip)],
];

// Webビルドの静的アセットを事前圧縮し、配信時の圧縮処理を省く。
const assets = (await readdir(assetsDir)).filter((file) =>
  /\.(js|css|wasm)$/.test(file),
);

await Promise.all(
  assets.map(async (file) => {
    const path = join(assetsDir, file);
    const content = await readFile(path);

    await Promise.all(
      compressions.map(async ([extension, compress]) => {
        const encoded = await compress(content);

        if (encoded.length < content.length) {
          await writeFile(`${path}.${extension}`, encoded);
        }
      }),
    );
  }),
);
