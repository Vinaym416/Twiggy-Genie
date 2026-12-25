import { useEffect, useState } from "react";
import {
  Copy,
  Check,
  ArrowUpRight,
  RefreshCw,
  Plug,
  Terminal,
} from "lucide-react";
import { AppFrame } from "./workspace";
import { Button } from "./ui";
import { useGenie } from "@/hooks/genie-context";
export function serverSlug(name) {
  let slug =
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 63)
      .replace(/-$/g, "") || "twiggy-genie";
  return [
    "workspace",
    "computer-use",
    "claude-in-chrome",
    "claude-preview",
    "claude-browser",
  ].includes(slug)
    ? `${slug}-app`
    : slug;
}
export function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
export function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <Button
        variant="outline"
        disabled={!value}
        aria-label={label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setError("");
          } catch {
            setError("Copy unavailable. Select and copy the text manually.");
          }
        }}
      >
        {copied ? <Check size={15} /> : <Copy size={15} />}{" "}
        {copied ? "Copied" : "Copy"}
      </Button>
      {error && (
        <p role="status" className="text-xs">
          {error}
        </p>
      )}
    </>
  );
}
export function ConnectInstructions({ appName = "Twiggy Genie", mcpUrl }) {
  const [originUrl, setOriginUrl] = useState("");
  const [client, setClient] = useState("ChatGPT");
  useEffect(
    () => setOriginUrl(new URL("/mcp", window.location.origin).toString()),
    [],
  );
  const url = mcpUrl || (import.meta.env.DEV ? originUrl : import.meta.env.MCP_URL || originUrl);
  const slug = serverSlug(appName);
  const command = `claude mcp add --scope user --transport http ${slug} ${shellQuote(url)}`;
  const claude = `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(appName)}&connectorUrl=${encodeURIComponent(url)}`;
  const connections = {
    ChatGPT: [
      <>
        Open{" "}
        <a
          href="https://chatgpt.com/#settings/Connectors/Advanced"
          target="_blank"
          rel="noreferrer"
        >
          ChatGPT’s Apps settings ↗
        </a>{" "}
        and enable Developer mode. Read its risk notice. If unavailable, ask
        your ChatGPT admin to enable it.
      </>,
      <>
        Open{" "}
        <a
          href="https://chatgpt.com/plugins#settings/Connectors?create-connector=true&redirectAfter=%2Fplugins"
          target="_blank"
          rel="noreferrer"
        >
          New plugin ↗
        </a>
        . Paste “{appName}” in the name field and the server URL above in the
        URL field.
      </>,
      "Review the details, check “I understand and want to continue”, then click “Create”. ChatGPT shows this warning for every custom MCP server.",
      "Enable the app from the chat composer, then ask ChatGPT to use it. Complete any authorization prompts.",
    ],
    Claude: [
      <>
        Open{" "}
        <a href={claude} target="_blank" rel="noreferrer">
          Add to Claude ↗
        </a>
        . The app name and URL are filled in.
      </>,
      "Review the details and click “Add”. Complete any sign-in or authorization prompts.",
      "If the prefilled form does not open, open Claude’s Connectors page, choose “Add custom connector”, name it and paste the URL above.",
      "Enable the connector from the chat composer, then ask Claude to use it.",
    ],
    "Claude Code": [
      <>
        Copy and run this command in your terminal:
        <div className="command-box">
          <code>{command}</code>
          <CopyButton value={command} label="Copy Claude Code command" />
        </div>
      </>,
      "Start Claude Code and run /mcp to confirm the app is connected. Sign in from that menu if the app’s tools require it.",
      "Ask Claude Code to use Twiggy Genie.",
    ],
    "Other MCP clients": [
      "Open your assistant’s MCP server or custom connector settings.",
      "Create a remote MCP server connection.",
      `Name the connection “${appName}” and paste the server URL above.`,
      "Finish any sign-in or authorization prompts.",
      "Enable the connection, then ask the assistant to use the app.",
    ],
  };
  const refresh = {
    ChatGPT: [
      "Open ChatGPT’s Plugins page and select this app.",
      "Scroll to “Information” and click “Refresh”.",
      "If the URL changed, delete the app and reconnect with the latest URL. ChatGPT cannot edit an existing app’s URL.",
      "Start a new chat and ask ChatGPT to use the app.",
    ],
    Claude: [
      "Open the Connectors page and select this connector.",
      "Refresh or update the connector’s tools.",
      "If the URL changed, remove the connector and reconnect. Claude cannot edit an existing connector’s URL.",
      "Ask Claude to use the app.",
    ],
    "Claude Code": [
      "Start a new Claude Code session. It loads the latest tools when it connects.",
      <>
        If the URL changed, run <code>claude mcp remove {slug}</code>, then run
        the install command above with the latest URL.
      </>,
      "Ask Claude Code to use the app.",
    ],
    "Other MCP clients": [
      "Open the client’s MCP server or connector settings.",
      "Select this app’s connection.",
      "Refresh the tool list, reload the server, or reconnect.",
      "If the URL changed, paste the latest URL from above.",
      "Start a new chat or session and ask the assistant to use the app.",
    ],
  };
  return (
    <>
      <section className="surface p-6">
        <h2 className="font-semibold flex gap-2">
          <Plug size={18} />
          Your MCP server URL
        </h2>
        <div className="url-box">
          <code>{url || "Preparing your deployment URL…"}</code>
          <CopyButton value={url} label="Copy MCP server URL" />
        </div>
        <p className="text-xs text-muted-foreground">
          The verified MCP connection uses Streamable HTTP and a Bearer token in the Authorization header. Use MCP Inspector or the official SDK for a confirmed connection. ChatGPT and Claude connectors may require OAuth or support different authentication; those integrations are not verified.
        </p>
      </section>
      <section className="surface p-6 mt-5">
        <h2 className="font-semibold mb-5">Connect your assistant</h2>
        <div className="client-tabs" role="group" aria-label="Choose assistant">
          {Object.keys(connections).map((c) => (
            <button
              key={c}
              aria-pressed={client === c}
              className={client === c ? "selected" : ""}
              onClick={() => setClient(c)}
            >
              {c}
            </button>
          ))}
        </div>
        <ol className="instruction-steps">
          {connections[client].map((step, i) => (
            <li key={i}>
              <span>{i + 1}</span>
              <div>{step}</div>
            </li>
          ))}
        </ol>
      </section>
      <section className="surface p-6 mt-5">
        <h2 className="font-semibold flex gap-2">
          <RefreshCw size={17} />
          Refresh after the app changes
        </h2>
        <p className="text-xs text-muted-foreground mt-2">
          Assistants cache their tool list. Refresh to get the latest tools.
        </p>
        <ol className="instruction-steps">
          {refresh[client].map((step, i) => (
            <li key={i}>
              <span>{i + 1}</span>
              <div>{step}</div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
export function ConnectPage() {
  const data = useGenie();
  const [notice,setNotice]=useState("");
  const [credential,setCredential]=useState(null);
  return (
    <AppFrame current="connect" data={data}>
      <main className="standard-page">
        <span className="eyebrow">TAKE GENIE WITH YOU</span>
        <h1>Meet your assistant, anywhere.</h1>
        <p className="page-subtitle">
          Connect your AI assistant to Twiggy Genie.
        </p>
        <ConnectInstructions />
        <section className="surface p-5">
          <h2>MCP Inspector</h2>
          <p>Select Streamable HTTP, paste the MCP URL above, and set the Authorization header to Bearer followed by a dedicated MCP token. It expires after 15 minutes or when you sign out.</p>
          {data.actions?.createMcpToken ? (
            <button className="btn btn-primary" onClick={async () => {
              setCredential(null);
              try { setCredential(await data.actions.createMcpToken()); setNotice("MCP token generated."); }
              catch (error) { setNotice(error.message); }
            }}>Generate MCP token</button>
          ) : <a href="/login">Sign in to generate an MCP token</a>}
          {credential && <div className="url-box">
            <code className="break-all">{credential.token}</code>
            <CopyButton value={credential.token} label="Copy MCP token" />
          </div>}
          {credential && <p>Expires at {new Date(credential.expiresAt).toLocaleTimeString()}</p>}
          <p role="status">{notice}</p>
        </section>
      </main>
    </AppFrame>
  );
}
