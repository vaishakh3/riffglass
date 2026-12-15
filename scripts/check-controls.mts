// Type-check the public package entry and its discriminated unions without emitting JavaScript.
import { openProject } from 'riffglass';
import type { ControlPreview, ControlProposal, Project, ProjectControl } from 'riffglass';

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
