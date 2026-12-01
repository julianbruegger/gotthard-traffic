// Asserts that single-reading queue glitches are dropped and real queues kept.
// Run: node scripts/test-history-clean.mjs   (needs Node >= 22.18 for TS type stripping)
import assert from 'node:assert/strict';

const { dropIsolatedSpikes } = await import(new URL('../src/lib/history-clean.ts', import.meta.url).href);

const p = (t, n, s = null, status = 'open') => ({
  t: `2026-12-01T${t}:00Z`, northQueueKm: n, northWaitMinutes: n ? n * 10 : null,
  southQueueKm: s, southWaitMinutes: s ? s * 10 : null, status,
});

// One 2 km reading between two empty ones (the 02:24 glitch seen live).
const glitch = dropIsolatedSpikes([p('01:21', null), p('01:24', 2, null, 'congested'), p('01:27', null)]);
assert.equal(glitch[1].northQueueKm, null);
assert.equal(glitch[1].northWaitMinutes, null);
assert.equal(glitch[1].status, 'open');

// A queue seen in two consecutive readings is real.
const real = dropIsolatedSpikes([p('12:00', null), p('12:03', 2), p('12:06', 3), p('12:09', null)]);
assert.equal(real[1].northQueueKm, 2);
assert.equal(real[2].northQueueKm, 3);

// Across a data gap the neighbour says nothing: keep the reading.
const gap = dropIsolatedSpikes([p('12:00', null), p('12:30', 2), p('12:33', null)]);
assert.equal(gap[1].northQueueKm, 2);

// Only the glitching direction is touched.
const mixed = dropIsolatedSpikes([p('12:00', null, 4), p('12:03', 1, 4), p('12:06', null, 4)]);
assert.equal(mixed[1].northQueueKm, null);
assert.equal(mixed[1].southQueueKm, 4);

// First and last readings are never dropped (no neighbour on one side).
const edges = dropIsolatedSpikes([p('12:00', 2), p('12:03', null), p('12:06', 2)]);
assert.equal(edges[0].northQueueKm, 2);
assert.equal(edges[2].northQueueKm, 2);

console.log('history-clean: ok');
