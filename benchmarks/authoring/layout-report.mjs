// See trial-report.mjs for build and replay commands.
import { publication } from './trial-report.mjs';

const pins = {
  schema: 'riffglass.layoutReport/1',
  revision: '6d6c24794f44b54cbd7cb2853e975e8d95216659',
  protocolSha256: '221efd30ad595605efefe9179497a18e625d11e9a38f3aa22667a60e93607cdb',
  requestsSha256: '5f9eea8e8a1dcc5aad579c1597dd137734c1b2f6aaaf0f3dd3615ec6c299c555',
  planSha256: 'cc7aa2a146bd43476f2a7a6c1af01a95bea3b0a124989ddc9501a471823564e6',
};

export const { engineAt, study, fromJournal, checkProfile, format, report, main } = publication('layout-trials', pins);
if (import.meta.main) await main();
