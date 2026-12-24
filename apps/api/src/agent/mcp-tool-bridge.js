import { connectMcpClient } from '../mcp/client.js';
import { mcpSchemas } from '../mcp/schemas.js';

// place_order is intentionally hidden from model-controlled tool dispatch. The
// deterministic controller owns final placement after explicit human approval.
export const HIDDEN_MODEL_TOOLS = Object.freeze(['place_order']);
export const MODEL_CALLABLE_TOOLS = Object.freeze([
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'track_order',
  'cancel_order',
]);
export const READ_ONLY_TOOLS = Object.freeze([
  'search_restaurants',
  'get_menu',
  'view_cart',
  'track_order',
]);
export const MUTATING_TOOLS = Object.freeze(['add_to_cart', 'cancel_order']);

const CALLABLE_SET = new Set(MODEL_CALLABLE_TOOLS);
const HIDDEN_SET = new Set(HIDDEN_MODEL_TOOLS);

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function sanitizeParameters(schema) {
  if (!isPlainObject(schema)) {
    return { type: 'object', properties: {} };
  }
  const copy = structuredClone(schema);
  delete copy.$schema;
  if (!isPlainObject(copy.properties)) copy.properties = {};
  if (copy.type !== 'object') copy.type = 'object';
  return copy;
}

function parseToolResult(raw) {
  if (raw && isPlainObject(raw.structuredContent)) {
    return raw.structuredContent;
  }
  const text = raw?.content?.find?.((entry) => entry?.type === 'text')?.text;
  if (typeof text === 'string') {
    try {
      const parsed = JSON.parse(text);
      if (isPlainObject(parsed)) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function invalidArgumentsMessage(error) {
  const issue = error?.issues?.[0];
  if (!issue) return 'Invalid tool arguments';
  const path = Array.isArray(issue.path) && issue.path.length > 0
    ? issue.path.join('.')
    : 'arguments';
  const message = String(issue.message ?? 'invalid value').slice(0, 160);
  return `Invalid ${path}: ${message}`;
}

export async function openMcpToolSession({
  url,
  token,
  headers,
  clientInfo,
  fetch: fetchImpl,
} = {}) {
  const connection = await connectMcpClient({
    url,
    token,
    headers,
    clientInfo,
    fetch: fetchImpl,
  });

  const closed = { value: false };
  async function close() {
    if (closed.value) return;
    closed.value = true;
    await connection.close();
  }

  try {
    const listed = await connection.client.listTools();
    const rawTools = Array.isArray(listed?.tools) ? listed.tools : [];
    const toolsByName = new Map();

    for (const tool of rawTools) {
      if (!tool || typeof tool.name !== 'string') continue;
      if (HIDDEN_SET.has(tool.name) || !CALLABLE_SET.has(tool.name)) continue;
      toolsByName.set(tool.name, tool);
    }

    const missing = MODEL_CALLABLE_TOOLS.filter((name) => !toolsByName.has(name));
    if (missing.length > 0) {
      throw new Error(`MCP server is missing required tools: ${missing.join(', ')}`);
    }

    const openAiTools = MODEL_CALLABLE_TOOLS.map((name) => {
      const tool = toolsByName.get(name);
      return {
        type: 'function',
        function: {
          name,
          description:
            typeof tool.description === 'string' ? tool.description : name,
          parameters: sanitizeParameters(tool.inputSchema),
        },
      };
    });

    async function invokeTool(name, rawArgs, { timeoutMs } = {}) {
      if (!isPlainObject(rawArgs)) {
        return {
          ok: false,
          protocolError: true,
          payload: {
            ok: false,
            error: {
              code: 'INVALID_ARGUMENTS',
              message: 'Tool arguments must be an object.',
              retryable: false,
            },
          },
          durationMs: 0,
        };
      }

      const schema = mcpSchemas[name]?.inputSchema;
      if (!schema) {
        return {
          ok: false,
          protocolError: true,
          payload: {
            ok: false,
            error: {
              code: 'TOOL_NOT_ALLOWED',
              message: 'No runtime schema is registered for that tool.',
              retryable: false,
            },
          },
          durationMs: 0,
        };
      }
      const parsed = schema.safeParse(rawArgs);
      if (!parsed.success) {
        return {
          ok: false,
          protocolError: true,
          payload: {
            ok: false,
            error: {
              code: 'INVALID_ARGUMENTS',
              message: invalidArgumentsMessage(parsed.error),
              retryable: false,
            },
          },
          durationMs: 0,
        };
      }

      const started = performance.now();
      const callOptions =
        Number.isFinite(timeoutMs) && timeoutMs > 0
          ? {
              timeout: Math.min(Math.max(100, Math.round(timeoutMs)), 120000),
              maxTotalTimeout: Math.min(
                Math.max(100, Math.round(timeoutMs)),
                120000
              ),
            }
          : undefined;
      let raw;
      try {
        raw = await connection.client.callTool(
          {
            name,
            arguments: parsed.data,
          },
          undefined,
          callOptions
        );
      } catch (err) {
        return {
          ok: false,
          protocolError: false,
          payload: {
            ok: false,
            error: {
              code: 'DEPENDENCY_UNAVAILABLE',
              message: 'MCP tool call failed; please retry later.',
              retryable: true,
            },
          },
          durationMs: Math.max(0, Math.round(performance.now() - started)),
          errorName: typeof err?.name === 'string' ? err.name.slice(0, 64) : 'Error',
        };
      }

      const payload = parseToolResult(raw);
      const durationMs = Math.max(0, Math.round(performance.now() - started));
      if (!payload) {
        return {
          ok: false,
          protocolError: true,
          payload: {
            ok: false,
            error: {
              code: 'MCP_PROTOCOL_ERROR',
              message: 'MCP tool returned an invalid response shape.',
              retryable: false,
            },
          },
          durationMs,
        };
      }

      const outputSchema = mcpSchemas[name]?.outputSchema;
      if (outputSchema && !outputSchema.safeParse(payload).success) {
        return {
          ok: false,
          protocolError: true,
          payload: {
            ok: false,
            error: {
              code: 'MCP_PROTOCOL_ERROR',
              message: 'MCP tool output failed runtime validation.',
              retryable: false,
            },
          },
          durationMs,
        };
      }

      const ok = raw?.isError !== true && payload.ok !== false;
      return {
        ok,
        protocolError: false,
        payload,
        isError: raw?.isError === true,
        durationMs,
      };
    }

    async function callTool(name, rawArgs, { timeoutMs } = {}) {
      if (
        typeof name !== 'string' ||
        !CALLABLE_SET.has(name) ||
        HIDDEN_SET.has(name)
      ) {
        return {
          ok: false,
          protocolError: true,
          payload: {
            ok: false,
            error: {
              code: 'TOOL_NOT_ALLOWED',
              message: 'That action is controlled by the application, not the model.',
              retryable: false,
            },
          },
          durationMs: 0,
        };
      }
      return invokeTool(name, rawArgs, { timeoutMs });
    }

    // Controller-only final placement. This method is never exposed in
    // openAiTools and is intentionally separate from model-callable dispatch.
    async function placeOrder(rawArgs, { timeoutMs } = {}) {
      if (!HIDDEN_SET.has('place_order')) {
        return {
          ok: false,
          protocolError: true,
          payload: {
            ok: false,
            error: {
              code: 'TOOL_NOT_ALLOWED',
              message: 'Final placement is not available.',
              retryable: false,
            },
          },
          durationMs: 0,
        };
      }
      return invokeTool('place_order', rawArgs, { timeoutMs });
    }

    return {
      openAiTools,
      toolNames: [...toolsByName.keys()],
      isModelCallable: (name) => CALLABLE_SET.has(name) && !HIDDEN_SET.has(name),
      callTool,
      placeOrder,
      close,
      connection,
    };
  } catch (err) {
    await close();
    throw err;
  }
}
