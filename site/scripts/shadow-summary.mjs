// Only aggregate accuracy metrics and archive health go to the Actions summary.
import { readFileSync, appendFileSync } from 'node:fs';

const status = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const lines = [
  '## Forecast comparison for ' + status.date,
  '',
  status.capturedAt ? 'Verified the V2 archive captured at ' + status.capturedAt + ' from the ' + status.build +
    ' build with ' + status.futurePeaks + ' future dates.' : 'Missing V2 archive. Check the traffic collector.',
  '',
  'Observed day ' + (status.observed ?? 'unavailable') + '. ' +
    (status.created ? 'Saved' : 'Verified existing') + ' V2 and V3 forecasts issued at ' +
    status.issuedAt + ' for leads of ' + status.leads.join(', ') + ' days. Training through ' +
    status.trainingThrough + '.',
];
const format = value => value === null ? '—' : value;
for (const week of status.weeks) {
  lines.push('', '## ' + week.start + ' to ' + week.end, '',
    'Matched daily forecasts. Each score shows V2 / V3. Lower mean absolute errors and fewer missed jams are better.',
    '', '| Lead | Group | Direction | Days | Hours | Hourly MAE (min) | Peak MAE (min) | Missed jams | Recall | Precision |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  let count = 0;
  for (const [lead, groups] of Object.entries(week.scores)) {
    for (const [group, directions] of Object.entries(groups)) {
      for (const [direction, { v2, v3 }] of Object.entries(directions)) {
        const metric = k => format(v2[k]) + ' / ' + format(v3[k]);
        lines.push('| ' + [lead, group, direction, v2.days, v2.hours,
          ...['hourlyMaeMin', 'peakMaeMin', 'missedJams', 'recall', 'precision'].map(metric)].join(' | ') + ' |');
        count++;
      }
    }
  }
  if (!count) lines.push('', 'No eligible matched forecasts yet.');
  if (week.fallbackDays) lines.push('', 'Days using observations from the daily API snapshot: ' + week.fallbackDays);
  lines.push('', '| Lead | Scored dates | Missing pair | Missing observations |', '| --- | ---: | ---: | ---: |');
  for (const [lead, c] of Object.entries(week.coverage)) {
    lines.push('| ' + [lead, c.scored, c.noPair, c.noObservation].join(' | ') + ' |');
  }
}
lines.push('', 'Next weekly report due ' + status.nextReport + ' (Europe/Zurich).', '');
const markdown = lines.join('\n');
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
console.log(markdown);
if (!status.capturedAt) {
  console.error('::error::Missing V2 capture. Check the collector and the forecast table expiry.');
  process.exitCode = 1;
} else if (status.futurePeaks < 31) {
  console.log('::warning::Refresh the V2 forecast table before it expires.');
}
if (!status.observed) console.log('::warning::No complete observed day in the latest V2 capture.');
if (status.weeks.some(w => Object.values(w.coverage).some(c => c.noObservation))) {
  console.log('::warning::Some paired forecasts could not be scored due to missing observations.');
}
