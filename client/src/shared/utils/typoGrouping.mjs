function matches(text, target) {
  if (!target) return [];
  const result = [];
  for (let at = text.indexOf(target); at >= 0; at = text.indexOf(target, at + Math.max(1, target.length))) result.push(at);
  return result;
}
function findTypoPosition(text, wrong, excerpt) {
  if (!wrong) return undefined;
  if (excerpt) {
    const contexts = matches(text, excerpt);
    const local = matches(excerpt, wrong);
    if (contexts.length === 1 && local.length === 1) return contexts[0] + local[0];
    if (contexts.length) return undefined;
  }
  const positions = matches(text, wrong);
  return positions.length === 1 ? positions[0] : undefined;
}
function describeTypoPosition(text, start, defaultFile = '') {
  const before = text.slice(0, start);
  const lines = before.split(/\r\n|\r|\n/);
  const fileMarkers = [...before.matchAll(/^# 文件：(.+)$/gm)];
  const sourceFile = fileMarkers.at(-1)?.[1]?.trim() || defaultFile;
  const chapter = [...before.matchAll(/^#{1,6}\s+(?!文件：)(.+)$/gm)].at(-1)?.[1]?.trim();
  const locationHint = [chapter, `解析原文第 ${lines.length} 行，第 ${lines.at(-1).length + 1} 列`].filter(Boolean).join(' · ');
  return { startOffset: start, sourceFile: sourceFile || undefined, locationHint };
}
function restoreTypoLocations(findings, text, fileName = '') {
  return (findings || []).map((item) => {
    let start = Number.isInteger(item.startOffset) && item.startOffset >= 0 && text.slice(item.startOffset, item.startOffset + item.wrongText.length) === item.wrongText ? item.startOffset : undefined;
    if (start === undefined) start = findTypoPosition(text, item.wrongText, item.originalExcerpt);
    return start === undefined ? { ...item, startOffset: undefined, locationHint: item.locationHint || '未能唯一定位，请结合原文手动确认' } : { ...item, ...describeTypoPosition(text, start, item.sourceFile || fileName) };
  });
}
function minimalEdit(wrong, correct) {
  const a = Array.from(wrong || ''), b = Array.from(correct || '');
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let endA = a.length, endB = b.length;
  while (endA > prefix && endB > prefix && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  return { wrong: a.slice(prefix, endA).join(''), correct: b.slice(prefix, endB).join(''), prefix: a.slice(0, prefix).join('').length };
}
function groupTypoFindings(findings) {
  const groups = new Map(), located = new Set();
  let unlocatedCount = 0;
  const corrections = new Map();
  for (const item of findings || []) {
    if (!item?.wrongText || item.wrongText === item.correctText) continue;
    const edit = minimalEdit(item.wrongText, item.correctText);
    const key = JSON.stringify([edit.wrong, edit.correct]);
    if (!groups.has(key)) groups.set(key, { id: key, wrongText: item.wrongText, correctText: item.correctText, occurrences: [], index: groups.size + 1 });
    const group = groups.get(key);
    if (item.wrongText.length < group.wrongText.length) { group.wrongText = item.wrongText; group.correctText = item.correctText; }
    const start = Number.isInteger(item.startOffset) && item.startOffset >= 0 ? item.startOffset + edit.prefix : undefined;
    const locationKey = start === undefined ? undefined : JSON.stringify([item.sourceFile || '', start, start + edit.wrong.length]);
    // Unknown locations remain individual records; similar excerpts are not proof of the same location.
    const existing = locationKey && group.occurrences.find((row) => row.locationKey === locationKey);
    if (existing) { existing.ids.push(item.id); continue; }
    group.occurrences.push({ ...item, ids: [item.id], locationKey, verified: start !== undefined });
    if (locationKey) {
      located.add(locationKey);
      if (!corrections.has(locationKey)) corrections.set(locationKey, new Set());
      corrections.get(locationKey).add(key);
    } else unlocatedCount++;
  }
  const result = [...groups.values()];
  return { groups: result, groupCount: result.length, locatedCount: located.size, unlocatedCount, detailCount: result.reduce((sum, group) => sum + group.occurrences.length, 0), conflictCount: [...corrections.values()].filter((keys) => keys.size > 1).length };
}
export { findTypoPosition, describeTypoPosition, restoreTypoLocations, groupTypoFindings, minimalEdit };
