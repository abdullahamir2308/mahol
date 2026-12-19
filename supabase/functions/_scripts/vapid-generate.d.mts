export function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }>;
export function upsertEnv(text: string, entries: Record<string, string>): string;
export function main(argv: string[]): Promise<number>;
