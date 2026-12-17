// Reads one second-level section of a pull request description, ignoring HTML comments and
// headings inside fenced code blocks.

function outsideFences(lines) {
  let fence;
  return lines.map((line) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === undefined) {
      if (marker !== undefined) fence = marker;
      return marker === undefined;
    }
    if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length) {
      fence = undefined;
    }
    return false;
  });
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Returns the section's lines, each marked `prose` unless it is inside a fenced code block, or
// undefined when the description has no `## <title>` heading.
export function sectionOf(body, title) {
  const lines = (body ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n');
  const prose = outsideFences(lines);
  const heading = new RegExp(`^##\\s+${escapeRegExp(title)}\\s*#*\\s*$`, 'i');
  const start = lines.findIndex((line, i) => prose[i] && heading.test(line.trim()));
  if (start === -1) return undefined;
  const end = lines.findIndex((line, i) => i > start && prose[i] && /^#{1,2}\s/.test(line.trim()));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .map((text, i) => ({ text, prose: prose[start + 1 + i] }));
}
