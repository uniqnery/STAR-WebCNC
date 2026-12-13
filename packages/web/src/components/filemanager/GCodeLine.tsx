import { useMemo } from 'react';

const word = /\([^)]*(?:\)|$)|;.*$|[GMSTON][+-]?(?:\d+(?:\.\d*)?|\.\d+)/gi;
const colors: Record<string, string> = {
  '(': 'program-token-muted',
  ';': 'program-token-muted',
  N: 'program-token-muted',
  O: 'program-token-command',
  G: 'program-token-command',
  M: 'program-token-machine',
  S: 'program-token-speed',
  T: 'program-token-tool',
};

export function GCodeLine({ text }: { text: string }) {
  const parts = useMemo(() => {
    const result: Array<{ text: string; color?: string }> = [];
    let offset = 0;
    for (const match of text.matchAll(word)) {
      const token = match[0];
      if (match.index > offset) result.push({ text: text.slice(offset, match.index) });
      result.push({ text: token, color: colors[token[0].toUpperCase()] });
      offset = match.index + token.length;
    }
    if (offset < text.length) result.push({ text: text.slice(offset) });
    return result;
  }, [text]);

  return <>{parts.map((part, index) => <span key={index} className={part.color}>{part.text}</span>)}</>;
}
