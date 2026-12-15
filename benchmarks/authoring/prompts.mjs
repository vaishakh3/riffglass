// Models get the same brief and correction policy. Neither arm gets a worked
// example of any requested product. No model invocation is needed to test this.
import { compactReference, quickGuide } from '../../src/reference.mjs';
import { briefs } from './judge.mjs';

const planSpec = `Write only a JSON object. Its "parts" array has 3 to 24 entries. Each part has these fields, in order:
"id" unique short name starting with a lowercase letter, then lowercase letters, digits or underscores
"shape" one of "box", "cylinder", "sphere"
"size" array in metres. For a box use [width,height,depth]. For a cylinder use [radius,height]. For a sphere use [radius]. Positive numbers 0.001 to 100.
"at" array of three numbers [x,y,z] locating the center in metres, left negative x, right positive x, higher positive y. A part spans from y minus half height to y plus half height. Cylinder axis along Y.
"color" string containing the exact #RRGGBB color.
All distances are decimal numbers, up to six decimal places. The host turns your parts into individually named, editable Riffglass meshes with color controls, a fitted camera, studio lighting, one full turn and all required exports. Omit film settings.`;

export function system(mode) {
  const direct = `Write only complete Riffglass source for main.rg. Use the guide's standard fitted turntable shortcut for this shot. Use primitive dimensions in metres. Box sizes are width, height, depth. For cylinder use radius, height along Y. For sphere use radius. The at method translates a part's center. Left negative x, right positive x, higher positive y. A part spans from y minus half height to y plus half height.
${quickGuide()}
${compactReference('geometry').signatures.join('\n')}`;
  return `Create one original prop for the given specification. Output only the requested file contents, with no explanations or Markdown. Use the exact sizes, shapes and colors in the request.\n${mode === 'plan' ? planSpec : direct}`;
}
export function question(task, previous) {
  const brief = briefs.simple.find(t => t.id === task);
  if (!brief) throw Error('Unknown brief.');
  const prompt = brief.brief + '\n' + briefs.contract;
  if (!previous) return prompt;
  const { errors, failure } = previous.check;
  const report = { errors, ...(failure && { location: failure.location, code: failure.code, context: failure.context, notes: failure.notes }) };
  return prompt + '\nYour previous answer failed. Correct it and return the entire file.\nPrevious answer\n' +
    previous.text + '\nChecker feedback\n' + JSON.stringify(report);
}

// GBNF narrows JSON syntax, arity and primitive families, without constraining
// the part count to a task, color choices, spatial layout, or actual dimensions.
export const grammar = String.raw`root ::= "{" ws "\"parts\"" colon "[" ws part sep part sep part (sep part){0,21} ws "]" ws "}"
ws ::= [ \t\r\n]{0,8}
colon ::= ws ":" ws
sep ::= ws "," ws
part ::= "{" ws "\"id\"" colon "\"" [a-z] [a-z0-9_]{0,39} "\"" sep "\"shape\"" colon shape sep "\"at\"" colon xyz sep "\"color\"" colon "\"#" [0-9A-Fa-f]{6} "\"" ws "}"
shape ::= "\"box\"" size num sep num sep num end | "\"cylinder\"" size num sep num end | "\"sphere\"" size num end
size ::= sep "\"size\"" colon "[" ws
end ::= ws "]"
xyz ::= "[" ws signed sep signed sep signed ws "]"
signed ::= "-"? num
num ::= ("0" | [1-9] [0-9]{0,2}) ("." [0-9]{1,6})?`;
