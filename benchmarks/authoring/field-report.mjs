// See trial-report.mjs for build and replay commands.
import { publication } from './trial-report.mjs';

const pins = {
  schema: 'riffglass.fieldReport/1',
  revision: '51d8ab166f11c83d49d17e388de3b38d85de5237',
  protocolSha256: '35e43693ef933fbd4ae0647f69780eeeb9ee7cf0d279a22938f3725b7cb559d1',
  requestsSha256: '8de34c433e00847bed6d1bbc2ff78a540aed0aa407c4ff77c9c6244f0b456daf',
  planSha256: 'bcc69654a9c51bab587ceeb82c149e99a4bcab2ab7eade5f02cdf0879b967f00',
};

export const { engineAt, study, fromJournal, checkProfile, format, report, main } = publication('field-trials', pins);
if (import.meta.main) await main();
