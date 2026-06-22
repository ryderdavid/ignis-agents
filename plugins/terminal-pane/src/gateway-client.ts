/**
 * Browser-safe gateway client. Uses `fetch` for session creation and the native
 * `WebSocket` for the PTY stream. No Node modules — loads under Ignis.
 */

export interface CreateSessionInput {
  cmd: string;
  cwd: string;
  env?: Record<string, string>;
}

export interface CreatedSession {
  id: string;
  wsPath: string;
}

export class GatewayClient {
  constructor(private gatewayUrl: string) {}

  setGatewayUrl(url: string): void {
    this.gatewayUrl = url;
  }

  private get httpBaseUrl(): string {
    return this.gatewayUrl.replace(/^ws/, "http");
  }

  async createSession(input: CreateSessionInput): Promise<CreatedSession> {
    const res = await fetch(`${this.httpBaseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transport: "term", ...input }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`gateway ${res.status}: ${body || res.statusText}`);
    }
    const body = (await res.json()) as CreatedSession;
    return body;
  }

  openTerm(wsPath: string): WebSocket {
    // gatewayUrl is ws://host:port — append the wsPath.
    const base = this.gatewayUrl.replace(/\/$/, "");
    return new WebSocket(`${base}${wsPath}`);
  }
}
