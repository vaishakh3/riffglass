// Follow-up to pilot/1. Use only public ModelPlan fields. Each row receives
// a distinct stable ID from the grammar. The model still chooses part count,
// shapes, sizes, colors, total height, relationships or coordinates.
const letters = Array.from('abcdefghijklmnopqrstuvwx');
function literal(value) { return JSON.stringify(JSON.stringify(value)); }

export function planGrammar(relative) {
  const lines = [
    'root ::= "{" ' + literal('height') + ' ":" num "," ' + literal('parts') + ' ":[" rowa "]}"',
    'num ::= ("0" | [1-9] [0-9]{0,2}) ("." [0-9]{1,6})?',
    'signed ::= "-"? num',
    'xyz ::= "[" signed "," signed "," signed "]"',
    'color ::= ' + JSON.stringify('"#') + ' [0-9a-fA-F]{6} ' + JSON.stringify('"'),
    'size ::= "," ' + literal('size') + ' ":["',
    'form ::= ' + literal('box') + ' size num "," num "," num "]" | ' +
      literal('cylinder') + ' size num "," num "]" | ' + literal('sphere') + ' size num "]"',
    'at ::= "," ' + literal('at') + ' ":" xyz',
  ];
  if (relative) {
    lines.push('side ::= ' + ['above', 'below', 'left', 'right', 'front', 'back'].map(literal).join(' | '));
    lines.push('relative ::= "," ' + literal('side') + ' ":" side "," ' + literal('offset') + ' ":" xyz "}"');
  }
  for (const [i, letter] of letters.entries()) {
    // Fall through only at the third or later part. Emit a real plan, with
    // earlier ID references constrained syntactically, including for repairs.
    const next = i === letters.length - 1 ? '' : ` ("," row${letters[i + 1]})${i < 2 ? '' : '?'}`;
    const position = relative && i > 0
      ? '"," ' + literal('place') + ' ":{" ' + literal('part') + ' ":" (' + letters.slice(0, i).map(literal).join(' | ') + ') relative'
      : 'at';
    lines.push(`row${letter} ::= "{" ${literal('id')} ":" ${literal(letter)} "," ${literal('color')} ":" color "," ${literal('shape')} ":" form ${position} "}"${next}`);
  }
  return lines.join('\n');
}

export function planPrompt(relative) {
  const layout = relative
    ? `Place only the first part with "at":[0,0,0]. Attach every other part using "place":{"part":"a","side":"above","offset":[0,0,0]}. Choose the correct earlier letter as anchor. The new part touches the outside of the anchor on the selected side: above (+Y), below (-Y), left (-X), right (+X), front (+Z), back (-Z). Then add the offset [x,y,z] in metres. Offset along X for horizontal shifts, negative left and positive right. Use a different offset to separate repeated parts. All-zero offset for a centered attachment.`
    : `Give each part an "at":[x,y,z] center in metres. Start at [0,0,0]. Left negative x, right positive x, higher positive y. To stack parts, add half of each height to go up one layer or subtract half of each height to go down. Place repeated parts at different coordinates.`;
  return `Return only a JSON ModelPlan. Pick an overall "height" in metres within the requested interval. "parts" lists the solids in construction order. Make every requested solid separately including repeated colors. IDs a,b,c,... are assigned in order. Choose each exact #RRGGBB color, shape and size.
Box [width,height,depth]. Use a much larger second number than the first for tall narrow objects and a much larger first number for wide flat objects. Cylinder [radius,height], vertical. Sphere [radius]. Use positive decimal measurements in metres.
${layout}
The host fits the assembly uniformly to your chosen height, preserves proportions, names the whole object product, creates editable color controls and handles the turntable, camera, lighting and exports. Do not add scenery.`;
}
