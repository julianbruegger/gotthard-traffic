import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseXml } from './fetch-data.mjs';

const { outputFiles } = await build({
  entryPoints: ['src/lib/traffic-map.ts'], platform: 'node', format: 'esm', bundle: true, write: false,
});
const { trafficMap } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const now = new Date('2026-11-09T20:00:00Z');
const data = {
  updated: now.toISOString(),
  tunnel: { status: 'congested', north: { queueKm: 20 }, south: { queueKm: 0.5 } },
  pass: { status: 'closed' },
  approachReports: {
    axen: { status: 'congested', queueKm: 2.5 },
    sonnenberg: { status: 'congested', queueKm: null },
    seelisberg: { status: 'closed', queueKm: null },
  },
};
// The optional local fetch should classify the same cases as test-approach-reports.php.
const record = (message, fields = '') => `<situationRecord>${fields}<generalPublicComment>
  <comment><value lang="de">${message}</value></comment></generalPublicComment></situationRecord>`;
const xml = [
  record('A4 Schwyz -&gt; Altdorf zwischen Brunnen und Sisikon Sachlage: Stau Länge [km] 2,5'),
  record('A4 Flüelen -&gt; Brunnen Axenstrasse Sachlage: Stau Länge [km] 1'),
  record('A2 Luzern -&gt; Gotthard Tunnel Sonnenberg-Tunnel Sachlage: stockender Verkehr'),
  record('A2 Gotthard -&gt; Luzern Tunnel Seelisberg-Tunnel Sachlage: Tunnel gesperrt Ursache: Unfall'),
  record('A2 Luzern -&gt; Gotthard Seelisbergtunnel Sachlage: Stau Länge [km] 4'),
  record('A2 Sonnenberg Sachlage: Tunnel gesperrt', '<overallStartTime>2099-01-01T00:00:00Z</overallStartTime>'),
  record('A4 Axenstrasse Sachlage: Strecke gesperrt', '<validityStatus>suspended</validityStatus>'),
  record('Aufgehoben: A4 Axenstrasse Sachlage: Stau Länge [km] 3'),
].join('');
assert.deepEqual(parseXml(xml).approachReports, data.approachReports);
assert.equal(parseXml(xml).tunnel.status, 'open');
const gotthard = record('A2 Luzern -&gt; Gotthard zwischen Wassen und Göschenen Sachlage: Stau Länge [km] 7');
assert.equal(parseXml(xml + gotthard).tunnel.north.queueKm, 7);

assert.deepEqual(trafficMap(data, 'en', now), {
  north: { width: 15, label: '20.0 km queue' },
  south: { width: 0.5, label: '0.5 km queue' },
  tunnel: { status: 'congested', label: 'Congested' },
  pass: { status: 'closed', label: 'Closed' },
  axen: { status: 'congested', label: '2.5 km queue' },
  sonnenberg: { status: 'congested', label: 'Congested' },
  seelisberg: { status: 'closed', label: 'Closure' },
});
const stale = trafficMap(data, 'de', new Date(+now + 21 * 60_000));
assert.deepEqual(stale.north, { width: 0, label: 'Keine Daten' });
assert.deepEqual(stale.south, stale.north);
assert.deepEqual(stale.tunnel, { status: 'unknown', label: 'Keine Daten' });
assert.deepEqual(stale.pass, stale.tunnel);
for (const id of ['axen', 'sonnenberg', 'seelisberg']) {
  assert.deepEqual(stale[id], { status: 'unknown', label: '' });
  assert.deepEqual(trafficMap({ ...data, approachReports: undefined }, 'de', now)[id], stale[id]);
}
assert.equal(trafficMap(data, 'de', now).seelisberg.label, 'Sperrung');

data.tunnel.north.queueKm = null;
assert.deepEqual(trafficMap(data, 'de', now).north, { width: 0, label: 'Kein Rückstau' });
data.tunnel.status = 'closed';
assert.equal(trafficMap(data, 'de', now).north.label, 'Gesperrt');
assert.equal(trafficMap(data, 'de', now).south.label, '0.5 km Stau');
data.tunnel.status = 'unknown';
assert.equal(trafficMap(data, 'en', now).north.label, 'No data');
data.updated = null;
assert.deepEqual(trafficMap(data, 'de', now), stale);
assert.deepEqual(trafficMap(null, 'de', now), stale);
console.log('ok   traffic map queues, closures and freshness');
