export interface AnsiSegment {
  text: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
}

const ANSI_FG: Record<number, string> = {
  30: '#4B5563',
  31: '#F87171',
  32: '#34D399',
  33: '#FBBF24',
  34: '#60A5FA',
  35: '#C084FC',
  36: '#22D3EE',
  37: '#E5E7EB',
  90: '#6B7280',
  91: '#FCA5A5',
  92: '#6EE7B7',
  93: '#FDE68A',
  94: '#93C5FD',
  95: '#D8B4FE',
  96: '#67E8F9',
  97: '#F9FAFB',
};

// Strip OSC sequences and non-SGR CSI control sequences, keeping printable text + newlines + SGR colors.
export function parseAnsiToSegments(raw: string): AnsiSegment[] {
  const cleaned = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // OSC sequences (e.g. window titles)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    // Non-SGR CSI sequences
    .replace(/\x1b\[[0-9;?]*[A-HJ-Za-ln-z]/g, '')
    // Single-char escape codes
    .replace(/\x1b[()][A-B0-2]/g, '');

  const segments: AnsiSegment[] = [];
  const regex = /\x1b\[([0-9;]*)m/g;
  let lastIndex = 0;
  let currentColor: string | undefined;
  let bold = false;
  let dim = false;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: cleaned.slice(lastIndex, match.index),
        color: currentColor,
        bold,
        dim,
      });
    }
    const codes = (match[1] || '0').split(';').map((c) => Number(c || 0));
    for (const code of codes) {
      if (code === 0) {
        currentColor = undefined;
        bold = false;
        dim = false;
      } else if (code === 1) {
        bold = true;
      } else if (code === 2) {
        dim = true;
      } else if (code === 22) {
        bold = false;
        dim = false;
      } else if (code === 39) {
        currentColor = undefined;
      } else if (ANSI_FG[code]) {
        currentColor = ANSI_FG[code];
      }
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    segments.push({
      text: cleaned.slice(lastIndex),
      color: currentColor,
      bold,
      dim,
    });
  }

  return segments;
}
