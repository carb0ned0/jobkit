// Use JobKit from your AI tools: the settings each app needs to start JobKit's MCP server
// (python3 -m jobkit mcp). Pure functions, so they are tested; the AI page shows them with Copy buttons.
// setup: {python, args, env} from the local server (/api/mcp), or null (the app runs without it).
export const DEFAULT = { python: "python3", args: ["-m", "jobkit", "mcp"], env: {} };

// A shell word, quoted only when it needs it (POSIX shells; Windows PowerShell takes the same single quotes).
export function shq(s) {
  s = String(s);
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'"'"'`)}'`;
}
const tomlStr = (s) => JSON.stringify(String(s)); // TOML basic strings use the same escapes as JSON

export function configs(setup) {
  const { python, args, env } = { ...DEFAULT, ...(setup || {}) };
  const envs = Object.entries(env || {});
  const server = { command: python, args, ...(envs.length ? { env } : {}) };
  const json = JSON.stringify({ mcpServers: { jobkit: server } }, null, 2);
  return [
    { id: "claude-code", name: "Claude Code", where: "Run once in a terminal:",
      text: `claude mcp add jobkit --scope user ${envs.map(([k, v]) => `-e ${k}=${shq(v)} `).join("")}-- ${[python, ...args].map(shq).join(" ")}` },
    { id: "gemini", name: "Gemini CLI", where: "Add to ~/.gemini/settings.json (merge with what is there):", text: json },
    { id: "codex", name: "Codex CLI", where: "Add to ~/.codex/config.toml:",
      text: `[mcp_servers.jobkit]\ncommand = ${tomlStr(python)}\nargs = [${args.map(tomlStr).join(", ")}]${envs.length ? `\nenv = { ${envs.map(([k, v]) => `${k} = ${tomlStr(v)}`).join(", ")} }` : ""}` },
    { id: "claude-desktop", name: "Claude Desktop", where: "Settings, Developer, Edit Config (claude_desktop_config.json), then restart Claude:", text: json },
    { id: "other", name: "Cursor, Windsurf, LM Studio and others", where: "Most apps that take MCP servers read the same JSON:", text: json },
  ];
}

// What an AI tool can do with JobKit, for the card.
export const TOOLS_TEXT = "search your jobs, read one job, add a job, change a job's status, list applications, read your master CV, your learning plan and courses, and write a lesson";
