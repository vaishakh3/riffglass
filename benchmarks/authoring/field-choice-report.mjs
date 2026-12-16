// See trial-report.mjs for build and replay commands.
import { publication } from './trial-report.mjs';

const pins = {
  schema: 'riffglass.fieldChoiceReport/1',
  revision: '8371e1a2f4db32ce0c928d11e70b17202a03f832',
  protocolSha256: 'ed8c85f94add6689e284417b0832721bc4102e38d1ab9ee97b452a3e351f70f7',
  requestsSha256: '8de34c433e00847bed6d1bbc2ff78a540aed0aa407c4ff77c9c6244f0b456daf',
  planSha256: '90d47b5ac379f2793dbe5c266f7d19653c502dab874c962636e02b441476bccf',
};

export const { engineAt, study, fromJournal, checkProfile, format, report, main } = publication('field-choice-trials', pins);
if (import.meta.main) await main();
