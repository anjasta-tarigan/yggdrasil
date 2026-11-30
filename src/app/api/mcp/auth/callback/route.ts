import { NextRequest, NextResponse } from "next/server";
import { assertSafeUrl, secureFetch } from "@/lib/security/ssrf";
import { deleteMcpSecret, mcpSecretKey, writeMcpSecret } from "@/lib/ai/mcp/secrets";
import { getMcpServerConfigs, updateMcpServer } from "@/lib/ai/mcp/manager";
import {
  decodeOAuthState,
  recordOAuthError,
  requestOrigin,
  takeOAuthFlow,
} from "@/lib/ai/mcp/oauth-flow";

export const dynamic = "force-dynamic";

/**
 * OAuth callback endpoint.
 *
 * The provider redirects back here with ?code=...&state=.... We verify the
 * signed state, consume the matching pending flow, redeem the code with its
 * PKCE verifier, store the tokens, mark the server configured, and redirect to
 * a small completion page. Failures land on the same page with an error code
 * and are recorded server-side so the settings tab's status poll can stop
 * waiting even when the flow finished in a different browser (e.g. the system
 * browser opened by the desktop app) and `window.opener` is unreachable.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  // Redirect back to the origin the browser used, not req.url's (which can be
  // `localhost` while the page is on 127.0.0.1 or a host alias).
  const origin = requestOrigin(req);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const providerError = url.searchParams.get("error");

  let stateData: Record<string, unknown> | null = null;
  if (state) {
    try {
      stateData = decodeOAuthState(state);
    } catch {
      stateData = null;
    }
  }

  const serverId = typeof stateData?.serverId === "string" ? stateData.serverId : undefined;
  const serverName = typeof stateData?.serverName === "string" ? stateData.serverName : undefined;
  const stateId = typeof stateData?.stateId === "string" ? stateData.stateId : undefined;

  if (providerError) {
    const errorCode = providerError === "access_denied" ? "access_denied" : "authorization_failed";
    console.warn(`[api/mcp/auth/callback] Provider returned "${providerError}" for ${serverName ?? serverId ?? "unknown server"}`);
    return failure(origin, errorCode, serverId, serverName);
  }

  if (!code || !state) {
    return failure(origin, "missing_code_or_state", serverId, serverName);
  }
  if (!stateData) {
    return failure(origin, "invalid_state");
  }
  if (!serverId || !stateId) {
    return failure(origin, "invalid_state");
  }

  const flow = takeOAuthFlow(stateId);
  if (!flow || flow.stateId !== stateId || flow.serverId !== serverId) {
    return failure(origin, "expired_state", serverId, serverName);
  }

  if (!getMcpServerConfigs().some((server) => server.id === serverId)) {
    return failure(origin, "unknown_server", serverId, serverName);
  }

  try {
    await assertSafeUrl(flow.tokenEndpoint);

    // Redeem the authorization code. PKCE and the resource indicator are
    // required by the MCP authorization spec; the client secret is included
    // only when dynamic client registration issued one.
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: flow.redirectUri,
      client_id: flow.clientId,
      code_verifier: flow.codeVerifier,
      resource: flow.resource,
    });
    if (flow.clientSecret) form.set("client_secret", flow.clientSecret);

    const tokenRes = await secureFetch(flow.tokenEndpoint, {
      method: "POST",
      timeoutMs: 10_000,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form.toString(),
    });

    if (!tokenRes.ok) {
      const detail = await tokenRes.text().catch(() => "");
      console.warn(
        `[api/mcp/auth/callback] Token exchange failed for "${serverName ?? serverId}" (${tokenRes.status}):`,
        detail.slice(0, 2_000)
      );
      return failure(origin, "token_exchange_failed", serverId, serverName);
    }

    const tokenData = await tokenRes.json().catch(() => null) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (!tokenData || typeof tokenData.access_token !== "string" || !tokenData.access_token) {
      return failure(origin, "invalid_token_response", serverId, serverName);
    }

    // Store tokens in the secrets store, keyed by server id to match the
    // resolution scheme used by overlayAuthCredentials in the manager.
    await writeMcpSecret(mcpSecretKey(serverId, "access_token"), tokenData.access_token);
    if (typeof tokenData.refresh_token === "string" && tokenData.refresh_token) {
      await writeMcpSecret(mcpSecretKey(serverId, "refresh_token"), tokenData.refresh_token);
    } else {
      await deleteMcpSecret(mcpSecretKey(serverId, "refresh_token"));
    }

    const expiresIn = typeof tokenData.expires_in === "number"
      ? tokenData.expires_in
      : typeof tokenData.expires_in === "string"
        ? Number(tokenData.expires_in)
        : Number.NaN;
    if (Number.isFinite(expiresIn) && expiresIn > 0) {
      await writeMcpSecret(mcpSecretKey(serverId, "token_expires_at"), String(Date.now() + expiresIn * 1000));
    } else {
      await deleteMcpSecret(mcpSecretKey(serverId, "token_expires_at"));
    }

    // Persist the client identity and token endpoint so refresh does not have
    // to re-derive them (and does not use a different client id).
    await writeMcpSecret(mcpSecretKey(serverId, "client_id"), flow.clientId);
    if (flow.clientSecret) await writeMcpSecret(mcpSecretKey(serverId, "client_secret"), flow.clientSecret);
    else await deleteMcpSecret(mcpSecretKey(serverId, "client_secret"));
    await writeMcpSecret(mcpSecretKey(serverId, "token_endpoint"), flow.tokenEndpoint);
    await writeMcpSecret(mcpSecretKey(serverId, "resource"), flow.resource);

    const current = getMcpServerConfigs().find((server) => server.id === serverId);
    if (current?.auth?.method === "api_key" && current.auth.apiKeyName) {
      await deleteMcpSecret(mcpSecretKey(serverId, current.auth.apiKeyName));
    }

    updateMcpServer(serverId, {
      auth: {
        method: "oauth",
        status: "configured",
        lastAuthenticatedAt: Date.now(),
        oauthScopes: flow.scopes.length > 0 ? flow.scopes : undefined,
      },
    });

    const params = new URLSearchParams({ serverId });
    if (serverName) params.set("serverName", serverName);
    return NextResponse.redirect(`${origin}/api/mcp/auth/complete?${params.toString()}`);
  } catch (err) {
    console.error("[api/mcp/auth/callback] Token exchange failed:", err);
    return failure(origin, "exchange_failed", serverId, serverName);
  }
}

function failure(
  origin: string,
  code: string,
  serverId?: string,
  serverName?: string
): NextResponse {
  const params = new URLSearchParams({ error: code });
  if (serverId) params.set("serverId", serverId);
  if (serverName) params.set("serverName", serverName);

  if (serverId) recordOAuthError(serverId, code);
  return NextResponse.redirect(`${origin}/api/mcp/auth/complete?${params.toString()}`);
}
