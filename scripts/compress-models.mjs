// Compress the source models in art/*.glb into public/*.glb for the game.
// Keeps node, bone, material and clip names (the code looks them up), so it does
// no joining, flattening or simplifying: dedup, prune, resample animation,
// resize textures to WebP (1024 px, or less per model, see CAPS), then meshopt geometry compression.
// Usage: npm run compress [-- name ...]
import { readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, resample, textureCompress, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const SRC = 'art', OUT = 'public', TEXTURE_SIZE = 1024;
// Smaller caps for models that are small on screen: less to decode and upload to the GPU.
// `slots` limits a cap to matching texture slots (e.g. keep the frog's colour map sharp for the shop).
// The slot's reel strips are tall and narrow (up to 512x7680): the usual box would squash them unreadable.
const MAX_SIZE = { 'slot-machine': 8192 };
const CAPS = {
  'bass': [{ size: 512 }], 'lava-bass': [{ size: 512 }],
  'hawk': [{ size: 512 }], 'lava-hawk': [{ size: 512 }],
  'snake': [{ size: 512 }], 'lava-snake': [{ size: 512 }],
  'frog': [{ size: 512, slots: /^(normalTexture|metallicRoughnessTexture)$/ }],
};
const only = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const mb = n => (n / 1048576).toFixed(2) + ' MB';

for (const file of readdirSync(SRC).filter(f => f.endsWith('.glb'))) {
  if (only.length && !only.some(n => file.startsWith(n))) continue;
  const doc = await io.read(join(SRC, file));
  await doc.transform(
    dedup(),
    prune({ keepLeaves: true, keepAttributes: false }),
    resample(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: Array(2).fill(MAX_SIZE[basename(file, '.glb')] ?? TEXTURE_SIZE) }),
    ...(CAPS[basename(file, '.glb')] ?? []).map(c => textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [c.size, c.size], slots: c.slots })),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const out = join(OUT, basename(file));
  await io.write(out, doc);
  console.log(`${file.padEnd(24)} ${mb(statSync(join(SRC, file)).size).padStart(9)} -> ${mb(statSync(out).size)}`);
}
