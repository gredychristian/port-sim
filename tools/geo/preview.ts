// Shows the map presets (src/data/maps/<id>.json) as text, to check a cut
// without starting the game: node tools/geo/preview.ts [id ...]
//   ' ' deep sea, '~' sea shallower than 5 m, '.' land below 3 m,
//   ':' below 15 m, '+' below 40 m, '#' higher. North is up.
import { readFileSync } from 'node:fs';
import { decodeHeights, sampleHeight } from '../../src/shared/terrain/heightmap.ts';

const ids = process.argv.slice(2);
const N = 60; // rows; two characters per row step, so the map looks square

for (const id of ids.length > 0 ? ids : ['surabaya', 'batam']) {
  const p = JSON.parse(readFileSync(`src/data/maps/${id}.json`, 'utf8'));
  const hm = decodeHeights(p.terrain.heightsDm, p.terrain.size);
  let max = -Infinity;
  let land = 0;
  for (const h of hm.heights) {
    max = Math.max(max, h);
    if (h >= 0) land++;
  }
  console.log(`${id}: darat ${Math.round((100 * land) / hm.heights.length)}%, tertinggi ${max} m`);
  console.log('jalan akses:', JSON.stringify(p.accessRoad.points));
  for (let r = 0; r < N; r++) {
    let line = '';
    for (let c = 0; c < N * 2; c++) {
      const x = ((c + 0.5) / (N * 2)) * hm.extentM;
      const z = -hm.extentM + ((r + 0.5) / N) * hm.extentM;
      const h = sampleHeight(hm, x, z);
      line += h < 0 ? (h > -5 ? '~' : ' ') : h < 3 ? '.' : h < 15 ? ':' : h < 40 ? '+' : '#';
    }
    console.log(line);
  }
}
