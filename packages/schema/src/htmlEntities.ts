const NAMED = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

/**
 * Decodes numeric entities and the common named ones in text read from a
 * page or feed: "Women&#39;s Hockey", "Science &amp; Math". `&nbsp;` becomes
 * a plain space. An unknown name or an out-of-range code stays as written.
 */
export function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/giu,
    (entity, decimal?: string, hex?: string, name?: string) => {
      const code = decimal
        ? Number(decimal)
        : hex
          ? Number.parseInt(hex, 16)
          : null;
      if (code !== null) {
        return code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : entity;
      }
      return NAMED.get(name?.toLowerCase() ?? "") ?? entity;
    },
  );
}
