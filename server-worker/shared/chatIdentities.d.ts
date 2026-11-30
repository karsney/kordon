type Identity = { clientId: string; nickname: string };
export function mentionName(token: string): string;
export function bindChatMentions(text: string, members: Iterable<Identity>, peers: Iterable<Identity>, previous?: Record<string, string>): Record<string, string>;
