type Git = (...args: string[]) => string;
export interface Hosting { headers: { source: string; headers: { key: string; value: string }[] }[] }
export const origin: string;
export const git: Git;
export const env: Record<string, string>;
export function wentLive(tag: string): number | undefined;
export function releases(git: Git, now?: number, ref?: string): string[];
export function mustBeOnMain(git: Git): void;
export function build(ref: string, place: string, name?: string): string;
export function keep(tags: string[], place: string, stage: string): string[];
export function headersFor(config: Hosting, path: string): Record<string, string>;
export function differences(folder: string, files: string[], config: Hosting, from?: string): Promise<{ file: string; why: string }[]>;
