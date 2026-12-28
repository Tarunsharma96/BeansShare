const EMAIL = /^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/;

/** Reads a file's text. Excel saves some files as UTF-16. */
export function decode(buffer) {
  const [a, b] = new Uint8Array(buffer);
  return new TextDecoder(a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8').decode(buffer);
}

/**
 * Finds the email addresses in a .csv file, whichever column they're in and whatever separates the columns.
 * `skipped` has the rows without a complete address, apart from a heading in the first row.
 */
export function findAddresses(text) {
  const found = new Set();
  const skipped = [];
  for (const [i, row] of text.split(/\r\n?|\n/).entries()) {
    if (!/[^\s,;"]/.test(row)) continue;
    const parts = row.split(/[\s,;<>"()]+/).filter((part) => part.includes('@'));
    const good = parts.filter((part) => EMAIL.test(part));
    for (const address of good) found.add(address.toLowerCase());
    if (!good.length && (i > 0 || parts.length)) skipped.push(row.trim());
  }
  return { found: [...found], skipped };
}
