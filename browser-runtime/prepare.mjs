import { copyFile, cp } from 'node:fs/promises';
const upstream = new URL('./node_modules/@paxalabs/poopeyasr/', import.meta.url);
const destination = new URL('../sinwa/web/paxa/', import.meta.url);
await cp(new URL('dist/', upstream), destination, {
  recursive: true,
  filter: (source) => !source.endsWith('.d.ts') && !source.endsWith('.map'),
});
for (const name of ['LICENSE', 'NOTICE']) {
  await copyFile(new URL(name, upstream), new URL(name, destination));
}
