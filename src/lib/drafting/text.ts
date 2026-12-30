const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/gi;

export function extractUrls(text: string, known: string[] = []): string[] {
  const found: string[] = [];
  const pattern = new RegExp(URL_PATTERN.source, "gi");
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const exact = known.find((k) => text.startsWith(k, m.index) && !/[\w/-]/.test(text[m.index + k.length] ?? ""));
    if (exact) {
      found.push(exact);
      pattern.lastIndex = m.index + exact.length;
    } else found.push(m[0].replace(/[.,;:!?]+$/, ""));
  }
  return found;
}

/** Replaces each URL with a placeholder, keeping any sentence punctuation that followed it. */
export function maskUrls(text: string, placeholder = "URL"): string {
  return text.replace(URL_PATTERN, (u) => placeholder + (u.match(/[.,;:!?]+$/)?.[0] ?? ""));
}

export function fold(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02bc`]/g, "'")
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Word count: each http(s) URL counts as one word. The rest is split on whitespace,
 * and a token counts when it contains at least one letter or digit.
 */
export function countWords(text: string): number {
  return maskUrls(text)
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/**
 * Sentences end at ".", "!" or "?" followed by whitespace or the end of the text.
 * Dots inside URLs, domains and numbers do not end a sentence. A trailing fragment counts as one.
 */
export function splitSentences(text: string): string[] {
  const masked = maskUrls(text.trim());
  if (!masked) return [];
  return masked
    .split(/(?<=[.!?]["')\]]*)\s+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

export function tokens(text: string): string[] {
  return fold(maskUrls(text, " ")).match(/[\p{L}\p{N}]+/gu) ?? [];
}

const STOPWORDS = new Set(
  "about after again also and are been before being but can could for from has have into its just more new not now our out over said says than that the their them then there these they this those through was were what when where which while who will with would you your team teams company announced announces update news".split(" "),
);

export function contentWords(text: string): string[] {
  return [...new Set(tokens(text).filter((t) => t.length >= 3 && !STOPWORDS.has(t)))];
}

export function stem(word: string): string {
  return word.length > 4 ? word.replace(/(ing|ed|es|s)$/, "") : word;
}

export function hasWords(haystack: string, phrase: string): boolean {
  const needle = tokens(phrase).join(" ");
  return needle !== "" && ` ${tokens(haystack).join(" ")} `.includes(` ${needle} `);
}

/** Case-insensitive match that also catches suffixed forms such as "supercharged". */
export function findBannedPhrases(text: string, phrases: string[]): string[] {
  const haystack = fold(text);
  return phrases.filter((phrase) => {
    const needle = fold(phrase);
    if (!needle) return false;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[\s-]+/g, "[\\s-]*");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}`, "u").test(haystack);
  });
}

export function findProducts(text: string, products: string[]): string[] {
  const squashed = fold(text).replace(/[^\p{L}\p{N}]+/gu, "");
  return products.filter((p) => {
    const needle = fold(p).replace(/[^\p{L}\p{N}]+/gu, "");
    return needle !== "" && squashed.includes(needle);
  });
}

export function claimCore(claim: string): string {
  return claim.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
}

export function numbersIn(text: string): string[] {
  return fold(maskUrls(text, " ")).match(/\d+(?:[.,]\d+)*/g) ?? [];
}
