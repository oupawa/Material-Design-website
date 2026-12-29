export interface LyricWord {
  start: number; // seconds
  duration: number; // seconds
  text: string;
}

export interface RichLyricLine {
  time: number; // seconds
  duration?: number;
  primary: string;
  translation: string;
  romaji: string;
  words?: LyricWord[];
}

export interface RawLyricBundle {
  lrc?: string;
  tlyric?: string;
  romalrc?: string;
  yrc?: string;
}

function isBilingualPair(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (/^(feat\.|ft\.|ver\.|version|inst\.?|remix|prod\.?)/i.test(b)) return false;
  const aHasCjk = /[\u4e00-\u9fff]/.test(a);
  const bHasCjk = /[\u4e00-\u9fff]/.test(b);
  const aHasForeign = /[A-Za-z\u3040-\u30ff\uac00-\ud7af]/.test(a);
  const bHasForeign = /[A-Za-z\u3040-\u30ff\uac00-\ud7af]/.test(b);
  return (aHasForeign && bHasCjk) || (aHasCjk && bHasForeign);
}

function splitTrailingParen(
  text: string,
  openCh: string,
  closeCh: string
): { primary: string; secondary: string } | null {
  if (!text.endsWith(closeCh)) return null;
  let depth = 0;
  let openIdx = -1;
  for (let i = text.length - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === closeCh) depth++;
    else if (ch === openCh) {
      depth--;
      if (depth === 0) {
        openIdx = i;
        break;
      }
    }
  }
  if (openIdx <= 0) return null;
  const left = text.slice(0, openIdx).trim();
  const right = text.slice(openIdx + 1, -1).trim();
  if (isBilingualPair(left, right)) {
    return { primary: left, secondary: right };
  }
  return null;
}

export function splitBilingualLine(text: string): { primary: string; secondary: string } {
  const trimmed = text.trim();
  if (!trimmed) return { primary: '', secondary: '' };

  if (trimmed.includes('\n')) {
    const [first, ...rest] = trimmed
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    return { primary: first || trimmed, secondary: rest.join(' ') };
  }

  const halfParen = splitTrailingParen(trimmed, '(', ')');
  if (halfParen) return halfParen;

  const fullParen = splitTrailingParen(trimmed, '（', '）');
  if (fullParen) return fullParen;

  const slashParts = trimmed.split(/\s+[/／]\s+/);
  if (slashParts.length === 2) {
    const left = slashParts[0].trim();
    const right = slashParts[1].trim();
    if (isBilingualPair(left, right)) {
      return { primary: left, secondary: right };
    }
  }

  return { primary: trimmed, secondary: '' };
}

interface TimedText {
  time: number;
  text: string;
}

function parseTimedLrc(raw: string): TimedText[] {
  if (!raw || !raw.trim()) return [];
  const out: TimedText[] = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const row of raw.split(/\r?\n/)) {
    const text = row.replace(regex, '').trim();
    if (!text) continue;
    // Skip NetEase JSON metadata credit lines like {"t":0,"c":[{"tx":"作词: ..."}]}
    if (text.startsWith('{') && text.endsWith('}')) continue;

    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(row)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const ms = match[3] ? Number(match[3].padEnd(3, '0')) / 1000 : 0;
      out.push({ time: min * 60 + sec + ms, text });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/**
 * Parses NetEase YRC word-by-word timed lyrics:
 * Example: `[12340,3210](12340,420,0)你(12760,380,0)好`
 */
function parseYrc(raw: string): RichLyricLine[] {
  if (!raw || !raw.trim()) return [];
  const lines: RichLyricLine[] = [];
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const tokenRe = /\((\d+),(\d+),\d+\)/g;

  for (const row of raw.split(/\r?\n/)) {
    const trimmed = row.trim();
    if (!trimmed || (trimmed.startsWith('{') && trimmed.endsWith('}'))) continue;
    const m = trimmed.match(lineRe);
    if (!m) continue;

    const lineStart = Number(m[1]) / 1000;
    const lineDur = Number(m[2]) / 1000;
    const body = m[3] || '';
    const words: LyricWord[] = [];

    // Locate all `(start,dur,0)` tokens first so parenthesized lyric text like `(Yeah!)` is preserved intact
    const tokens: Array<{ start: number; duration: number; index: number; end: number }> = [];
    tokenRe.lastIndex = 0;
    let tm: RegExpExecArray | null;
    while ((tm = tokenRe.exec(body)) !== null) {
      tokens.push({
        start: Number(tm[1]) / 1000,
        duration: Math.max(0.05, Number(tm[2]) / 1000),
        index: tm.index,
        end: tm.index + tm[0].length,
      });
    }

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const nextIndex = i + 1 < tokens.length ? tokens[i + 1].index : body.length;
      const text = body.slice(tok.end, nextIndex);
      if (!text) continue;
      words.push({
        start: tok.start,
        duration: tok.duration,
        text,
      });
    }

    const primary = words.map((w) => w.text).join('').trim();
    if (!primary) continue;

    lines.push({
      time: lineStart,
      duration: lineDur > 0 ? lineDur : undefined,
      primary,
      translation: '',
      romaji: '',
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function attachSecondaryTrack(lines: RichLyricLine[], secondary: TimedText[], field: 'translation' | 'romaji'): void {
  if (lines.length === 0 || secondary.length === 0) return;

  for (const item of secondary) {
    let bestIdx = -1;
    let bestDiff = 0.55; // match within 550ms tolerance
    for (let i = 0; i < lines.length; i++) {
      const diff = Math.abs(lines[i].time - item.time);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      } else if (lines[i].time > item.time + bestDiff) {
        break;
      }
    }
    if (bestIdx >= 0 && !lines[bestIdx][field] && item.text !== lines[bestIdx].primary) {
      lines[bestIdx][field] = item.text;
    }
  }
}

export function parseRichLyrics(bundle: RawLyricBundle): RichLyricLine[] {
  const yrcLines = parseYrc(bundle.yrc || '');
  const translations = parseTimedLrc(bundle.tlyric || '');
  const romaji = parseTimedLrc(bundle.romalrc || '');

  if (yrcLines.length > 0) {
    attachSecondaryTrack(yrcLines, translations, 'translation');
    attachSecondaryTrack(yrcLines, romaji, 'romaji');
    return yrcLines;
  }

  const rawMain = parseTimedLrc(bundle.lrc || '');
  if (rawMain.length === 0) return [];

  const merged: RichLyricLine[] = [];
  for (const item of rawMain) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.time - item.time) <= 0.08) {
      if (!prev.translation && item.text !== prev.primary) {
        prev.translation = item.text;
      }
    } else {
      const split = splitBilingualLine(item.text);
      merged.push({
        time: item.time,
        primary: split.primary,
        translation: split.secondary,
        romaji: '',
      });
    }
  }

  // Compute approximate duration for each line from next timestamp
  for (let i = 0; i < merged.length; i++) {
    const next = merged[i + 1];
    if (next && next.time > merged[i].time) {
      merged[i].duration = Math.min(18, next.time - merged[i].time);
    }
  }

  attachSecondaryTrack(merged, translations, 'translation');
  attachSecondaryTrack(merged, romaji, 'romaji');
  return merged;
}

export function findActiveLyricIndex(lines: RichLyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1;
  // Tight 60ms perceptual audio-visual lead (driven at 60/120fps rAF, not 250ms timeupdate)
  const target = currentTime + 0.06;
  if (target < lines[0].time) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
