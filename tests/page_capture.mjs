import assert from 'node:assert/strict';
import {cropTile} from '../browser-runtime/page-capture/tiles.mjs';
assert.deepEqual(cropTile(0, 720, 0, 1700), {sourceY: 0, targetY: 0, height: 720});
assert.deepEqual(cropTile(720, 720, 720, 1700), {sourceY: 0, targetY: 720, height: 720});
assert.deepEqual(cropTile(980, 720, 1440, 1700), {sourceY: 460, targetY: 1440, height: 260});
assert.equal(cropTile(980, 720, 1700, 1700), null);
assert.throws(() => cropTile(800, 720, 720, 1700), /jumped/);
console.log('PASS full-page capture overlap, bounds and missing-tile validation');
