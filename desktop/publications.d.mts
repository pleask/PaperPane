export type Publication = { site: string; id: string; url: string }
export function publication(input: unknown): Publication | undefined
export function doiId(input: unknown): string | undefined
export function titleKey(input: unknown): string
export function distinctiveTitle(value: string): boolean
export function safeTitle(entry: string, title: string): boolean
