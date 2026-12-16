// Build each request from the complete host transcript. Never append this
// lossy view to the journal. Budgets measure serialized UTF-8, not tokens.
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const matches = (value, re) => typeof value === 'string' && re.test(value);
const sha = value => matches(value, /^[a-f0-9]{64}$/);
const file = value => matches(value, /^(?:[\w-]+[./])*[\w-]+\.rg$/) && value.length <= 499;
const target = value => matches(value, /^[A-Za-z_]\w{0,127}$/);
function parse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// A group is one assistant call batch plus one contiguous reply per ID.
// All other messages, including every original user image, stay intact.
function partition(messages) {
  const blocks = [], groups = [];
  for (let i = 0; i < messages.length;) {
    const message = messages[i++], calls = message?.tool_calls;
    if (!['system', 'user', 'assistant'].includes(message?.role)) return;
    if (calls == null || Array.isArray(calls) && !calls.length) {
      blocks.push(message);
      continue;
    }
    if (message.role !== 'assistant' || !Array.isArray(calls)) return;
    const pending = new Map();
    for (const call of calls) {
      if (!call?.id || typeof call.id !== 'string' || pending.has(call.id) || typeof call.function?.name !== 'string') return;
      pending.set(call.id, call.function);
    }
    const group = [message], pairs = [];
    while (pending.size) {
      const reply = messages[i++];
      if (reply?.role !== 'tool' || !pending.has(reply.tool_call_id)) return;
      pairs.push([pending.get(reply.tool_call_id), reply]);
      pending.delete(reply.tool_call_id);
      group.push(reply);
    }
    groups.push({ group, pairs });
    blocks.push(group);
  }
  return { blocks, groups };
}

// A retry can refresh its pins. A different request, value or preservation
// constraint cannot retire an earlier refusal. Argument order is conservative.
const pins = new Set(['expectedSha256', 'fingerprint', 'previewFingerprint', 'revision', 'sheetRevision']);
function outcome([fn, reply]) {
  const { name } = fn, args = parse(fn.arguments);
  const scope = JSON.stringify([name, args], (key, value) => pins.has(key) ? undefined : value);
  const text = reply.content;
  if (reply.isError || typeof text !== 'string' || text.startsWith('Host error:') ||
      !args || typeof args !== 'object' || Array.isArray(args)) return { scope, args };
  if (name === 'host_read_resource') return { scope, data: {} };
  const result = parse(text.replace(/\n\[\d+ image block\(s\) not shown to this model\]$/, ''));
  const data = result?.data;
  if (result?.ok !== true || !Array.isArray(result.diagnostics) || result.diagnostics.length ||
      result.isError || !data || typeof data !== 'object' || data.diagnostic || data.error ||
      data.reason || data.audit?.eligible === false ||
      name.endsWith('_apply') && (data.applied !== true || !sha(data.sha256)) ||
      data.status && !['proposed', 'succeeded', 'queued', 'running'].includes(data.status)) return { scope, args };
  if (name === 'riffglass_control_preview' && args.request !== undefined) {
    const edit = data.apply;
    if (data.status !== 'proposed' || !edit || edit.target !== args.target ||
        ![edit.expectedSha256, edit.revision, edit.fingerprint, edit.previewFingerprint].every(sha)) return { scope, args };
  }
  return { scope, name, args, data };
}

// Only structured MCP facts enter the assistant's data record. Never insert
// source, tool arguments, error messages or instructions into that record.
function observations(groups) {
  const facts = {}, protectedGroups = new Set(), pending = new Map();
  const clearPins = () => { for (const key of pins) delete facts[key]; };
  function source(path, digest, creating = false) {
    if (!file(path) || !(sha(digest) || creating && digest === null)) return;
    if (facts.path !== path || facts.expectedSha256 !== digest) clearPins();
    Object.assign(facts, { path, expectedSha256: digest });
  }
  for (const { group, pairs } of groups) {
    const results = pairs.map(outcome);
    const failures = results.filter(r => !r.data);
    if (failures.length) {
      // A parallel sibling is not a later retry. Keep the batch verbatim
      // and invalidate every digest, even when another call succeeded.
      clearPins();
      for (const { scope, args } of failures) {
        if (target(args?.target)) facts.target = args.target;
        if (file(args?.path)) facts.path = args.path;
        if (!pending.has(scope)) pending.set(scope, []);
        pending.get(scope).push(group);
      }
      continue;
    }
    for (const { scope, name, args, data } of results) {
      if (['queued', 'running'].includes(data.status)) continue;
      pending.delete(scope);
      if (!/^riffglass_(initialize|project|source_read|check|(?:control|patch|edit)_(?:preview|apply)|preview_frame|inspect)$/.test(name)) continue;
      const current = args.target ?? data.target, path = data.path ?? data.entry ?? args.path;
      const preview = name.endsWith('_preview');
      const saved = preview ? data.apply?.fingerprint : data.fingerprint;
      if (preview || name.endsWith('_apply') || name === 'riffglass_initialize' ||
          target(current) && current !== facts.target ||
          sha(saved) && saved !== facts.fingerprint ||
          sha(data.sheetRevision) && data.sheetRevision !== facts.sheetRevision) clearPins();
      if (target(current)) facts.target = current;
      if (name === 'riffglass_project' && Array.isArray(data.files)) {
        const entry = data.files.find(f => f?.path === (facts.path ?? data.entry));
        if (entry && !entry.readOnly) source(entry.path, entry.sha256);
      } else if (name === 'riffglass_check') {
        const control = Array.isArray(data.controls) && data.controls.find(c => !c?.readOnly && file(c?.path));
        const key = facts.path ?? Object.keys(data.revisions ?? {})[0] ?? control?.path;
        source(key, data.revisions?.[key] ?? (control?.path === key ? control?.sha256 : undefined));
        if (sha(data.sheetRevision)) facts.sheetRevision = data.sheetRevision;
      } else if (preview) {
        // The draft digest is not the revision on disk.
        const expected = data.apply?.expectedSha256 ?? data.previousSha256 ?? args.expectedSha256;
        source(path, expected, args.expectedSha256 === null);
        if (sha(data.apply?.revision)) facts.revision = data.apply.revision;
        const next = data.apply?.previewFingerprint ?? data.fingerprint;
        if (sha(next)) facts.previewFingerprint = next;
      } else if (name.endsWith('_apply') || name === 'riffglass_initialize' || name === 'riffglass_source_read') {
        if (!data.readOnly) source(path, data.sha256);
      }
      if (target(current) && sha(saved)) facts.fingerprint = saved;
    }
  }
  for (const batch of pending.values()) for (const group of batch) protectedGroups.add(group);
  const summary = Object.keys(facts).length ? { role: 'assistant', content: JSON.stringify({ toolData: facts }) } : null;
  return { protectedGroups, summary };
}

// maxTurns limits the ordinary recent window. Older unresolved batches are
// extra. The serialized byte limit is hard, including the assistant envelope.
export function compactTurns(messages, { maxTurns = 3, maxBytes = 24000 } = {}) {
  if (![maxTurns, maxBytes].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError('Expected positive integer limits');
  const split = Array.isArray(messages) && partition(messages);
  if (!split) return { messages: null, reason: 'invalid_history', receipt: null };
  const { groups, blocks } = split;
  const { protectedGroups, summary } = observations(groups);
  const receipt = { inputBytes: bytes(messages), outputBytes: 0, omittedGroups: 0, summaryBytes: 0,
    protectedGroups: protectedGroups.size };
  const omitted = new Set(), cost = summary ? bytes(summary) : 0;
  let requiredBytes = receipt.inputBytes;
  for (let i = 0; i < groups.length - 1; i++) {
    if (i >= groups.length - maxTurns && requiredBytes <= maxBytes) break;
    const { group } = groups[i];
    if (protectedGroups.has(group)) continue;
    if (!omitted.size && summary) requiredBytes += cost + 1;
    // Removing an array of messages also removes one separating comma.
    requiredBytes -= bytes(group) - 1;
    omitted.add(group);
  }
  if (requiredBytes > maxBytes) return { messages: null, reason: 'core_exceeds_budget', receipt: { ...receipt, requiredBytes } };
  const view = blocks.flatMap(block => {
    if (!omitted.has(block)) return block;
    receipt.omittedGroups++;
    if (receipt.omittedGroups === 1 && summary) return summary;
    return [];
  });
  receipt.outputBytes = requiredBytes;
  if (omitted.size) receipt.summaryBytes = cost;
  return { messages: structuredClone(view), receipt };
}
