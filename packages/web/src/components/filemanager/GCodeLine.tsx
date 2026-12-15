import { useMemo } from 'react';

const word = /\([^)]*(?:\)|$)|;.*$|[A-Z][ \t]*[+-]?(?:\d+(?:\.\d*)?|\.\d+|#\d+)/gi;

export function GCodeLine({ text }: { text: string }) {
  const parts = useMemo(() => {
    const result: Array<{ text: string; color?: string }> = [];
    let offset = 0;
    let addressIndex = 0;
    for (const match of text.matchAll(word)) {
      const token = match[0];
      if (match.index > offset) result.push({ text: text.slice(offset, match.index) });
      const isComment = token.startsWith('(') || token.startsWith(';');
      const color = isComment ? 'program-token-muted'
        : addressIndex++ % 2 === 0 ? 'program-token-alternate' : 'program-token-command';
      result.push({ text: token, color });
      offset = match.index + token.length;
    }
    if (offset < text.length) result.push({ text: text.slice(offset) });
    return result;
  }, [text]);

  return <>{parts.map((part, index) => <span key={index} className={part.color}>{part.text}</span>)}</>;
}
