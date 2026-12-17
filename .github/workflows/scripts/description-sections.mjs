// Reads one second-level section of a pull request description, ignoring HTML comments and
// headings inside fenced code blocks.

const FENCE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

// Marks each line `prose` unless it is inside a fenced code block, and removes HTML comments
// that start outside one. A comment that spans lines removes those lines' text but keeps them.
function readLines(text) {
  const lines = [];
  let fence;
  let comment = false;
  for (const raw of text.split('\n')) {
    if (fence !== undefined) {
      const match = FENCE.exec(raw);
      if (
        match !== null &&
        match[1][0] === fence[0] &&
        match[1].length >= fence.length &&
        match[2].trim() === ''
      ) {
        fence = undefined;
      }
      lines.push({ text: raw, prose: false });
      continue;
    }
    let line = raw;
    if (comment) {
      const end = line.indexOf('-->');
      if (end === -1) {
        lines.push({ text: '', prose: true });
        continue;
      }
      line = line.slice(end + 3);
      comment = false;
    }
    line = line.replace(/<!--[\s\S]*?-->/g, '');
    const open = line.indexOf('<!--');
    if (open !== -1) {
      line = line.slice(0, open);
      comment = true;
    }
    const marker = comment ? null : FENCE.exec(line);
    if (marker !== null) {
      fence = marker[1];
      lines.push({ text: line, prose: false });
      continue;
    }
    lines.push({ text: line, prose: true });
  }
  return lines;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Returns the section's lines, each marked `prose` unless it is inside a fenced code block, or
// undefined when the description has no `## <title>` heading.
export function sectionOf(body, title) {
  const lines = readLines((body ?? '').replace(/\r\n?/g, '\n'));
  const heading = new RegExp(`^##\\s+${escapeRegExp(title)}\\s*#*\\s*$`, 'i');
  const start = lines.findIndex(({ text, prose }) => prose && heading.test(text.trim()));
  if (start === -1) return undefined;
  const end = lines.findIndex(
    ({ text, prose }, i) => i > start && prose && /^#{1,2}\s/.test(text.trim()),
  );
  return lines.slice(start + 1, end === -1 ? undefined : end);
}
