import {test} from 'node:test';import assert from 'node:assert/strict';
import {resolveTiles,PUBLIC_BOUNDS} from '../server/physics.js';
test('dragged tile pushes neighboring tile and all tiles stay within table bounds',()=>{
 const tiles=[{id:'a',x:0,z:0,angle:.25},{id:'b',x:.1,z:.1,angle:0},{id:'c',x:20,z:20,angle:0}];
 resolveTiles(tiles,PUBLIC_BOUNDS,.86,1.18,'a');assert.equal(tiles[0].x,0);assert.ok(Math.hypot(tiles[1].x,tiles[1].z)>.7);
 for(const t of tiles){assert.ok(Math.abs(t.x)<=5.8);assert.ok(Math.abs(t.z)<=4.5)}
});
