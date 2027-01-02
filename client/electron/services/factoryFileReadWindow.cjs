const pageSize = 2400;

function createFileReadWindow({ paged }) {
  const visible = new Map();
  function page(action, file, offset, limit) {
    if (typeof file.content !== 'string') return file;
    const previous = visible.get(action.path);
    const totalCharacters = file.content.length;
    const sameVersion = file.hash && file.hash === previous?.hash;
    if (paged && action.refresh !== true && sameVersion && offset >= previous.start && offset < previous.end && Math.min(offset + limit, totalCharacters) <= previous.end) {
      const nextOffset = previous.end < totalCharacters ? previous.end : undefined;
      return { file: file.file, hash: file.hash, offset, totalCharacters, nextOffset, truncated: nextOffset !== undefined, alreadyRead: true,
        notice: nextOffset === undefined ? '上下文中已有该范围的内容。用已读片段继续修改或核验。' : '上下文中已有该范围的内容。需要后续正文时，直接使用 nextOffset。' };
    }
    const size = paged && sameVersion && offset > previous.start && offset <= previous.end ? Math.max(limit, pageSize) : limit;
    const content = file.content.slice(offset, offset + size);
    const nextOffset = offset + content.length < totalCharacters ? offset + content.length : undefined;
    return { ...file, content, offset, totalCharacters, truncated: nextOffset !== undefined, nextOffset };
  }
  function remember(path, result) {
    if (!paged || !result.hash || typeof result.content !== 'string' || !result.content.length) return;
    const previous = visible.get(path);
    const start = result.offset, end = start + result.content.length;
    const connected = previous?.hash === result.hash && start <= previous.end && end >= previous.start;
    visible.set(path, { hash: result.hash, start: connected ? Math.min(start, previous.start) : start,
      end: connected ? Math.max(end, previous.end) : end });
  }
  return { page, remember, clear: () => visible.clear() };
}

module.exports = { createFileReadWindow };
