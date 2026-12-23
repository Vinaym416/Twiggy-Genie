import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const DEFAULT_MCP_CLIENT_INFO = Object.freeze({
  name: 'twiggy-mcp-client',
  version: '1.0.0',
});

export function createMcpTransport({
  url = process.env.MCP_INTERNAL_URL,
  token,
  headers = {},
  fetch: fetchImpl,
} = {}) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new TypeError('A non-empty bearer token is required');
  }
  if (!url) {
    throw new TypeError('An MCP endpoint URL is required');
  }

  const endpoint = url instanceof URL ? new URL(url.toString()) : new URL(String(url));
  if (endpoint.username || endpoint.password) {
    throw new TypeError('MCP endpoint URL must not contain credentials');
  }

  const requestHeaders = {
    ...headers,
    Authorization: `Bearer ${token}`,
  };

  return new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: requestHeaders },
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

export function createMcpClient(clientInfo = DEFAULT_MCP_CLIENT_INFO) {
  return new Client(clientInfo, { capabilities: {} });
}

export async function connectMcpClient({
  url = process.env.MCP_INTERNAL_URL,
  token,
  headers,
  clientInfo = DEFAULT_MCP_CLIENT_INFO,
  fetch: fetchImpl,
} = {}) {
  const transport = createMcpTransport({
    url,
    token,
    headers,
    fetch: fetchImpl,
  });
  const client = createMcpClient(clientInfo);

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      await client.close();
    } catch {
      // Closing an already terminated transport is not an application error.
    }
  };

  try {
    await client.connect(transport);
  } catch (err) {
    await close();
    throw err;
  }

  return { client, transport, close };
}
