type List = Record<string, string | Record<string, string>>;
export const locales: string[];
export function checkOne(locale: string, english: List, translated: List): { errors: string[]; warnings: string[] };
export function check(asked?: string[], englishApp?: List, englishBot?: List): { errors: string[]; warnings: string[] };
