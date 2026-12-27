import { writeFileSync } from 'node:fs';
import { fitTemplates, mergeReports, sources } from './holiday-fit';
const { reports, hourly, archive } = sources();
if (!hourly.length) throw new Error('Restore local TCS timing data with python scripts/build-archive-traffic.py --private-pdf <path>. See docs/archive-traffic.md.');
const days = mergeReports(reports, archive, hourly);
const templates = fitTemplates(days);
writeFileSync('src/data/holiday-profiles.json', JSON.stringify(templates, null, 2) + '\n');
console.log(days.length, 'distinct dates,', Object.keys(templates).length, 'Easter and winter profiles');
