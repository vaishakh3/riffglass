// Type-check the public package entry and its discriminated unions without emitting JavaScript.
import { composeModel, draftLayout, layoutModel, linkLayout, openProject } from 'riffglass';
import type { ControlPreview, ControlProposal, LayoutInventory, LinkedLayout, PartChangeRequirement, PartRequirement, PartSelection, PartSetPreview, PartSetRequest, Project, ProjectControl } from 'riffglass';

export function checkMeasurements(project: Project) {
  const sheetRevision = project.partSheet('Model').sheetRevision;
  const part = ['dial_right', 'radius', '6cm'] as const;
  const requireChange = ['diameter', 'by', '-6cm'] as const satisfies PartChangeRequirement;
  const request = { sheetRevision, part, requireChange } as const satisfies PartSelection;
  project.proposeControl('Model', request);
  project.previewControl('Model', request);
  project.proposeControl('Model', { sheetRevision, part, requireChange: ['diameter', '120mm'] });
  project.proposeControl('Model', { sheetRevision, part, requireChange: ['z'] });
  project.proposeControl('Model', { sheetRevision, part, requireChange: ['color', '#ffffff'] });
  // @ts-expect-error A field is required.
  project.proposeControl('Model', { sheetRevision, part, requireChange: [] });
  // @ts-expect-error Colors have no relative edits.
  project.proposeControl('Model', { sheetRevision, part, requireChange: ['color', 'by', '#111111'] });
  // @ts-expect-error Attachment faces are not fields.
  project.proposeControl('Model', { sheetRevision, part, requireChange: ['right'] });
  // @ts-expect-error A measurement must be a string.
  project.proposeControl('Model', { sheetRevision, part, requireChange: ['z', 0.1] });
  // @ts-expect-error Control ID requests cannot carry a part change requirement.
  project.proposeControl('Model', { sheetRevision, selection: ['main.rg#a', 0.1], requireChange });
}

export function preserveMotion(project: Project) {
  const film = project.film('Mira');
  // @ts-expect-error Motion key preservation takes a boolean.
  film.animationGlb({ motionKeys: 'on' });
  return film.animationGlb({ motionKeys: true, subdivisions: 2, range: [0, 96] });
}

export function inspectDetail(project: Project) {
  const sheetRevision = project.controlSheet('Film').sheetRevision;
  const request = { sheetRevision, shot: 'detail', control: 'main.rg#start_detail', part: 'port', size: '240x192', limit: 120 };
  const preview = project.previewOrbit('Film', request);
  // @ts-expect-error The angle limit must be a number
  project.previewOrbit('Film', { ...request, limit: '180deg' });
  // @ts-expect-error A preview needs an exact part
  project.previewOrbit('Film', { sheetRevision, shot: 'detail', control: request.control, size: '240x192', limit: 120 });
  if (preview.status === 'declined') return preview.reason;
  const { trials, winner } = preview.search;
  const angle: number = preview.value;
  return [angle, trials[winner]?.samples, preview.comparison.changedPixels, preview.inspection.png];
}

export function moveLamp(project: Project) {
  const { sheetRevision, parts } = project.placementSheet('Model');
  const lamp = parts.find(part => part.key === 'lamp');
  if (!lamp?.support) return;
  const request = { sheetRevision, child: lamp.key, support: 'engine', side: 'front' } as const;
  const preview = project.previewPlacement('Model', request, { compare: true, views: ['front', 'back'] });
  project.previewPlacement('Model', { sheetRevision, move: 'Move the lamp to the front of the engine.', keepPartSizes: true });
  const rigid = project.previewPlacement('Model', { ...request, keepPartSizes: true });
  if (rigid.status === 'proposed' && rigid.fit) rigid.fit.after.toFixed(4);
  // @ts-expect-error A fit adjustment is calculated from the model.
  project.previewPlacement('Model', { ...request, keepPartSizes: 0.9 });
  // @ts-expect-error Do not mix a typed placement with a direction.
  project.previewPlacement('Model', { ...request, move: 'Put the lamp behind the engine' });
  // @ts-expect-error A direct face placement cannot target the center.
  project.previewPlacement('Model', { ...request, side: 'center' });
  if (preview.status === 'declined') {
    // @ts-expect-error Declined drafts never expose a patch.
    preview.edits;
    return preview.reason;
  }
  return [preview.previous.side, preview.audit.moved[0]?.delta, preview.comparison?.changedPixels];
}

function display(control: ProjectControl): string {
  switch (control.kind) {
    case 'string': return control.format === 'hex6' ? control.value.toUpperCase() : control.value;
    case 'boolean': return control.value ? 'on' : 'off';
    case 'number': return control.value.toString() + control.unit;
  }
}

export function preview(folder: string, target: string, request: string): string {
  const project = openProject(folder);
  const proposal = project.proposeControl(target, request);
  if (proposal.status === 'declined') return proposal.reason;
  const original = project.controls(target).find(control => control.id === proposal.id);
  if (!original) throw new Error('Control missing from target');
  const value = proposal.type === 'Bool' ? (proposal.value ? 'on' : 'off') :
    proposal.type === 'String' ? proposal.value : proposal.value.toString() + original.unit;
  return original.label + '  ' + display(original) + ' → ' + value + ' (' + proposal.affectedTargets.join(', ') + ')';
}

export function changes(project: Project, name: string, id: string, value: number): readonly number[] {
  const result: ControlPreview = project.previewControl(name, {
    sheetRevision: project.controlSheet(name).sheetRevision, selection: [id, value],
  }, { compare: true, size: '144x144' });
  if (result.status === 'declined') {
    // @ts-expect-error A declined request has no pictures.
    result.inspection;
    return [];
  }
  const pictures: Uint8Array = result.inspection.png;
  if (!pictures.length) throw new Error('Empty inspection');
  // @ts-expect-error A comparison is optional.
  result.comparison.saved.png;
  return result.comparison?.changedPixels ?? [];
}

// Intentionally invalid uses. An unused @ts-expect-error is a type-check failure.
function invalid(project: Project, proposal: ControlProposal) {
  // @ts-expect-error A direction must be text.
  project.proposeControl('CreekCrossing', 7);
  // @ts-expect-error Only accepted proposals have a source offset.
  proposal.offset;
  if (proposal.status === 'proposed' && proposal.type === 'Length') {
    proposal.value.toFixed(2);
    // @ts-expect-error A length cannot be a string.
    proposal.value.trim();
    // @ts-expect-error A proposal is read-only.
    proposal.value = 6;
  }
}

const deck = { id: 'deck', shape: 'box', color: '#48715e', proportion: 'flat' } as const;
const feet = { id: 'foot', shape: 'box', color: '#efbe78', proportion: 'small', on: 'deck', side: 'below' } as const;
const parsed = draftLayout('A flat #4977dd box tray. A tiny #aae6fe sphere above the tray.');
parsed.height.toFixed(3);
composeModel(layoutModel(parsed));
// @ts-expect-error The parser takes a brief, not a numeric plan.
draftLayout(parsed);

const inventory = { parts: [deck, { ...deck, id: 'foot', count: 2 }] } as const satisfies LayoutInventory;
const links = 'deck root\nfoot below deck x';
const linked: LinkedLayout = linkLayout(inventory, links);
if (linked.status === 'invalid') {
  linked.diagnostic.context?.line?.toLowerCase();
  // @ts-expect-error An invalid reply has no partial plan.
  linked.plan;
  // @ts-expect-error An invalid reply has no partial layout.
  linked.layout;
} else {
  linked.otherTouches.toFixed();
  linked.plan.height.toFixed(3);
  composeModel(linked.plan);
  layoutModel(linked.layout);
}
// @ts-expect-error The inventory cannot preassign a support and side.
linkLayout({ parts: [deck, feet] }, links);
// @ts-expect-error The reply must be text.
linkLayout(inventory, parsed);

const fitted = layoutModel({ parts: [{ ...feet, axis: 'x', count: 2 }, deck] });
composeModel({ ...fitted, height: fitted.height / 2 });
// @ts-expect-error Rows must declare their axis.
layoutModel({ parts: [deck, { ...feet, count: 2 }] });
// @ts-expect-error A root cannot be a row.
layoutModel({ parts: [{ ...deck, count: 2, axis: 'z' }] });
// @ts-expect-error The support and side belong together.
layoutModel({ parts: [{ ...deck, on: 'foot' }] });

export function movePart(project: Project): ControlProposal {
  const { sheetRevision, rows } = project.partSheet('Model');
  const { spatial, exports } = project.partSheet('Model', { spatial: true });
  exports[0]?.path.toLowerCase();
  if ('rows' in spatial) {
    for (const [, shape, at, dims, paint] of spatial.rows) {
      if (shape === 'roundedBox') dims.bevel.toFixed();
      if (shape === 'sphere') {
        dims.radius.toFixed();
        // @ts-expect-error Spheres have no width field.
        dims.width.toFixed();
      }
      at[2].toFixed();
      paint?.toLowerCase();
    }
  } else spatial.reason.toLowerCase();
  // @ts-expect-error The ordinary part sheet has no spatial context.
  project.partSheet('Model').spatial;
  for (const row of rows) {
    if (row[1] === 'color') row[2].toLowerCase();
    else row[3][0].toFixed(2);
  }
  project.previewControl('Model', { sheetRevision, part: ['knob', 'diameter', '120mm'] });
  // @ts-expect-error A color can only be set absolutely.
  project.proposeControl('Model', { sheetRevision, part: ['knob', 'color', 'by', '#123456'] });
  // @ts-expect-error A measurement must include its unit.
  project.proposeControl('Model', { sheetRevision, part: ['knob', 'radius', 0.06] });
  return project.proposeControl('Model', { sheetRevision, part: ['knob', 'z', 'by', '-9cm'] });
}

export function guardPart(project: Project) {
  const sheetRevision = project.partSheet('Model').sheetRevision;
  const requirePart = { shape: 'cylinder', paint: '#FFF1CB', extreme: 'rightmost' } as const satisfies PartRequirement;
  const part = ['dialRight', 'diameter', 'by', '+20mm'] as const;
  const request = { sheetRevision, part, requirePart } as const satisfies PartSelection;
  project.proposeControl('Model', request);
  project.previewControl('Model', request);
  project.proposeControl('Model', { sheetRevision, part, requirePart: { paint: null } });
  project.proposeControl('Model', { sheetRevision, part, requirePart: { extreme: 'lowest' } });
  project.proposeControl('Model', { sheetRevision, part, requirePart: { shape: 'roundedBox' } });
  // @ts-expect-error A requirement needs at least one criterion.
  project.proposeControl('Model', { sheetRevision, part, requirePart: {} });
  // @ts-expect-error Use a supported local-axis extreme.
  project.proposeControl('Model', { sheetRevision, part, requirePart: { extreme: 'nearest' } });
  // @ts-expect-error Unsupported primitive.
  project.proposeControl('Model', { sheetRevision, part, requirePart: { shape: 'torus' } });
  // @ts-expect-error Criteria cannot be attached to ID selections.
  project.proposeControl('Model', { sheetRevision, selection: ['main.rg#a', 0.1], requirePart });
  // @ts-expect-error Unknown nested fields.
  project.previewControl('Model', { sheetRevision, part, requirePart: { shape: 'box', key: 'left' } });
}

export function checkPartSet(project: Project) {
  const { sheetRevision } = project.partSheet('Model');
  const request = { sheetRevision, shape: 'box', paint: '#19344c', count: 2,
    change: ['height', 'by', '+5cm'] } as const satisfies PartSetRequest;
  const draft: PartSetPreview = project.previewPartSet('Model', request, { compare: true, views: ['front'] });
  if (draft.status === 'proposed') {
    for (const edit of draft.edits) {
      if (edit.field === 'color') edit.value.toUpperCase();
      else edit.value.toFixed(4);
    }
    draft.comparison?.changedPixels[0]?.toFixed();
  } else {
    draft.reason.toLowerCase();
    // @ts-expect-error A declined set exposes no partial edits.
    draft.edits;
  }
  project.previewPartSet('Model', { ...request, change: ['color', '#8743c5'], preserveTargets: ['Film'] });
  // @ts-expect-error A count of one belongs to the individual edit workflow.
  project.previewPartSet('Model', { ...request, count: 1 });
  // @ts-expect-error Relative color edits are unsupported.
  project.previewPartSet('Model', { ...request, change: ['color', 'by', '#222222'] });
  // @ts-expect-error A set needs a value.
  project.previewPartSet('Model', { ...request, change: ['width'] });
  // @ts-expect-error A selection cannot be mixed into a whole-set change.
  project.previewPartSet('Model', { ...request, part: ['dial', 'radius', '30mm'] });
}
