export interface OutboundMessage {
  to: string;
  subject: string;
  text: string;
  headers: Record<string, string>;
}

export interface EmailProvider {
  readonly mode: 'dry-run' | 'live';
  send(message: OutboundMessage): Promise<{ messageId?: string }>;
}

export class DryRunEmailProvider implements EmailProvider {
  readonly mode = 'dry-run' as const;

  async send(message: OutboundMessage): Promise<{ messageId: string }> {
    console.info('[outreach:dry-run]', JSON.stringify({
      to: message.to,
      subject: message.subject,
      headers: message.headers,
      bodyCharacters: message.text.length,
    }));
    return { messageId: `dry-run-${Date.now()}` };
  }
}

export function getEmailProvider(): EmailProvider {
  // A live provider is intentionally not selected until the account owner chooses one.
  return new DryRunEmailProvider();
}
