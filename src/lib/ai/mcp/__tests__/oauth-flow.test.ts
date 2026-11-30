import { describe, it, expect, vi } from "vitest";
import {
  OAUTH_ERROR_TTL_S,
  OAUTH_FLOW_TTL_MS,
  openOAuthFlow,
  recordOAuthError,
  requestOrigin,
  sealOAuthFlow,
  storeOAuthFlow,
  takeOAuthError,
  takeOAuthFlow,
  type PendingOAuthFlow,
} from "../oauth-flow";

vi.stubEnv("APP_SECRET", "oauth-flow-test-secret-with-enough-entropy");

function flow(overrides: Partial<PendingOAuthFlow> = {}): PendingOAuthFlow {
  return {
    stateId: "state-1",
    serverId: "mcp-test",
    serverName: "Test Server",
    clientId: "client-1",
    clientSecret: "secret-1",
    redirectUri: "https://app.example/api/mcp/auth/callback",
    tokenEndpoint: "https://auth.example/token",
    resource: "https://mcp.example/mcp",
    scopes: ["mcp"],
    codeVerifier: "verifier-1",
    issuedAt: Date.now(),
    ...overrides,
  };
}

describe("sealed OAuth flow", () => {
  it("round-trips a flow", () => {
    const value = flow();
    expect(openOAuthFlow(sealOAuthFlow(value))).toEqual(value);
  });

  it("keeps an optional client secret undefined when absent", () => {
    const value = flow();
    delete value.clientSecret;
    expect(openOAuthFlow(sealOAuthFlow(value))?.clientSecret).toBeUndefined();
  });

  it("rejects expired flows", () => {
    const sealed = sealOAuthFlow(flow({ issuedAt: Date.now() - OAUTH_FLOW_TTL_MS - 1 }));
    expect(openOAuthFlow(sealed)).toBeNull();
  });

  it("rejects tampered or missing values", () => {
    const sealed = sealOAuthFlow(flow());
    expect(openOAuthFlow(sealed.slice(0, -4) + "AAAA")).toBeNull();
    expect(openOAuthFlow("not-a-sealed-flow")).toBeNull();
    expect(openOAuthFlow(null)).toBeNull();
    expect(openOAuthFlow("")).toBeNull();
  });

  it("rejects structurally invalid payloads", () => {
    const sealed = sealOAuthFlow(flow({ tokenEndpoint: "" }));
    expect(openOAuthFlow(sealed)).toBeNull();
  });
});

describe("pending flow store", () => {
  it("hands a flow to the callback exactly once", () => {
    const value = flow({ stateId: "store-once" });
    storeOAuthFlow(value);
    expect(takeOAuthFlow("store-once")).toEqual(value);
    expect(takeOAuthFlow("store-once")).toBeNull();
  });

  it("drops expired flows", () => {
    storeOAuthFlow(flow({ stateId: "store-expired", issuedAt: Date.now() - OAUTH_FLOW_TTL_MS - 1 }));
    expect(takeOAuthFlow("store-expired")).toBeNull();
  });

  it("records and clears a terminal error", () => {
    recordOAuthError("mcp-err", "access_denied");
    expect(takeOAuthError("mcp-err")).toBe("access_denied");
    expect(takeOAuthError("mcp-err")).toBeNull();
  });

  it("drops stale errors", () => {
    const now = Date.now();
    recordOAuthError("mcp-stale", "token_exchange_failed");
    vi.spyOn(Date, "now").mockReturnValue(now + OAUTH_ERROR_TTL_S * 1000 + 1);
    try {
      expect(takeOAuthError("mcp-stale")).toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("requestOrigin", () => {
  it("prefers the browser Host header over req.url's internal origin", () => {
    const req = new Request("http://localhost:2302/api/mcp/auth/start", {
      headers: { Host: "127.0.0.1:2302" },
    });
    expect(requestOrigin(req)).toBe("http://127.0.0.1:2302");
  });

  it("honours forwarded host and proto", () => {
    const req = new Request("http://localhost:2302/api/mcp/auth/start", {
      headers: {
        Host: "localhost:2302",
        "x-forwarded-host": "app.example.com",
        "x-forwarded-proto": "https",
      },
    });
    expect(requestOrigin(req)).toBe("https://app.example.com");
  });

  it("falls back to the request URL for a malformed Host header", () => {
    const req = new Request("http://localhost:2302/api/mcp/auth/start", {
      headers: { Host: "bad host" },
    });
    expect(requestOrigin(req)).toBe("http://localhost:2302");
  });
});
