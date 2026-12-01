// Regression check for pointy tops: a cone master must give one-piece halves whose funnel sits on a pour neck.
import { defaultParams, generateMould } from '../src/core/mould';
import { components, makeCone } from './shapes';

const res = generateMould(makeCone(), { ...defaultParams, resolution: 140 });
const parts = { halfA: components(res.halfA), halfB: components(res.halfB), base: components(res.base) };
console.log('cone pieces per part', parts, 'silicone ml', res.stats.siliconeVolumeMl.toFixed(1));
process.exit(Object.values(parts).every((c) => c === 1) ? 0 : 1);
