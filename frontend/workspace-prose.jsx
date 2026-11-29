import React from 'react';

const sourceId = /(?<![\w-])[\w-]{24}(?![\w-])/g;
const inline = /\[[^\]\n]+\]\([^\n)]+\)|\[[^\]\n]*[\w-]{24}[^\]\n]*\]|\([^()\n]*[\w-]{24}[^()\n]*\)|\*\*[^*\n]+\*\*|__[^_\n]+__|\+\+[^+\n]+\+\+|==[^=\n]+==|\*[^*\n]+\*|`[^`\n]+`|(?<![\w-])[\w-]{24}(?![\w-])/g;

function inlineText(text, ids, cite) {
  const children = [];
  let index = 0;
  for (const { 0: match, index: start } of text.matchAll(inline)) {
    children.push(text.slice(index, start));
    index = start + match.length;
    const refs = [...new Set(match.match(sourceId)?.filter(id => ids.has(id)))];
    if (refs.length && (ids.has(match) || /^[[(\x60]/.test(match))) children.push(...refs.map(id => cite(id, `${start}-${id}`)));
    else if (match.startsWith('**') || match.startsWith('__')) children.push(<strong key={start}>{match.slice(2, -2)}</strong>);
    else if (match.startsWith('++')) children.push(<u key={start}>{match.slice(2, -2)}</u>);
    else if (match.startsWith('==')) children.push(<mark key={start}>{match.slice(2, -2)}</mark>);
    else if (match.startsWith('*')) children.push(<em key={start}>{match.slice(1, -1)}</em>);
    else if (match.startsWith('`')) children.push(<code key={start}>{match.slice(1, -1)}</code>);
    else children.push(match.replace(/^\[([^\]]+)\]\([^)]+\)$/, '$1'));
  }
  children.push(text.slice(index));
  return children;
}

export function WorkspaceProse({ text, ids = new Set(), cite }) {
  const groups = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) { groups.push({ tag: null }); continue; }
    const bullet = trimmed.match(/^([-*]|\d+[.)])\s+(.+)$/);
    const tag = bullet ? /^\d/.test(bullet[1]) ? 'ol' : 'ul' : 'p';
    const value = bullet ? bullet[2] : trimmed.replace(/^#{1,6}\s+/, '');
    if (groups.at(-1)?.tag === tag) groups.at(-1).lines.push(value);
    else groups.push({ tag, lines: [value] });
  }
  return <div className="workspace-prose">{groups.map(({ tag: Tag, lines }, i) => {
    if (!Tag) return null;
    if (Tag === 'p') return <p key={i}>{lines.map((line, j) => <React.Fragment key={j}>{j > 0 && <br />}{inlineText(line, ids, cite)}</React.Fragment>)}</p>;
    return <Tag key={i}>{lines.map((line, j) => <li key={j}>{inlineText(line, ids, cite)}</li>)}</Tag>;
  })}</div>;
}
