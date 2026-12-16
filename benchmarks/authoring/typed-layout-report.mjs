// See trial-report.mjs for build and replay commands.
import { publication } from './trial-report.mjs';

const pins = {
  schema: 'riffglass.typedLayoutReport/1',
  revision: '9974e48427690ae125f012bdd710162e8fc8e838',
  protocolSha256: 'd55c93222a4daf89936c4c2f39256fa9477094ad5a95481075d8ffece9f45a0b',
  requestsSha256: 'bc20c091c34c910671d3be051840b2e1b45ca641f22fce43bb1caf1e08444fe9',
  planSha256: '2e6b29371274b5eccc7fea121de4484e7bb26045bc229741b299d3e6eb667d87',
};

export const { engineAt, study, fromJournal, checkProfile, format, report, main } = publication('typed-layout-trials', pins);
if (import.meta.main) await main();
