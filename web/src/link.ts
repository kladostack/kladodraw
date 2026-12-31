/** A drawing can come from someone else, so a link is checked before each use. */
const ALLOWED = new Set(["http:", "https:", "mailto:"]);

/** Completes what the user typed. Returns null when it is not a link to a page. */
export const toPageLink = (text: string): string | null => {
  const typed = text.trim();
  // "localhost:8080" looks like it had a scheme, "https://" and "mailto:" have one.
  const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d+(\/|$))/i.test(typed);
  try {
    const url = new URL(hasScheme ? typed : `${/^(localhost|127\.)/i.test(typed) ? "http" : "https"}://${typed}`);
    return ALLOWED.has(url.protocol) && !/\s/.test(typed) ? url.href : null;
  } catch {
    return null;
  }
};
