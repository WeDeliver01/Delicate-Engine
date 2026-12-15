/** `%` and `_` are wildcards to ILIKE. A customer with one in their name did not mean that. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => "\\" + c);
}
