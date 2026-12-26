export type Words = Record<string, string | { one: string; other: string }>;
export function read(files: string[]): { words: Words; problems: string[]; where: Record<string, string> };
export function app(): ReturnType<typeof read>;
export function bot(): ReturnType<typeof read>;
