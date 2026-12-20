/**
 * Token estimates (about 4 characters per token). They are labelled as
 * estimates everywhere they appear.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export class TokenLedger {
  calls = 0;
  used = 0;
  saved = 0;

  /**
   * Record one tool result and return its footer line.
   * @param result the text being returned to Claude (without the footer)
   * @param fullChars characters Claude would have read by pasting the whole files instead
   */
  record(result: string, fullChars = 0): string {
    const used = estimateTokens(result);
    const saved = Math.max(0, Math.ceil(fullChars / 4) - used);
    this.calls++;
    this.used += used;
    this.saved += saved;
    const savedPart = saved > 0 ? ` · saved ~${saved.toLocaleString("en-US")} vs. pasting the files` : "";
    return `${result}\n\n~${used.toLocaleString("en-US")} tokens${savedPart} (estimate)`;
  }
}
