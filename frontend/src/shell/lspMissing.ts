/** True the first time `lang` is reported missing; remembers it in `told`. */
export function firstMissing(told: Set<string>, lang: string): boolean {
  if (told.has(lang)) {
    return false;
  }
  told.add(lang);
  return true;
}
