import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// The credential ID is configuration. The header value stays in the n8n credential store.
export function preparePilotWorkflow(workflow, credentialId) {
  if (workflow.id !== "ZVNZSVSogiqU3qoK" || !/^[a-zA-Z0-9_-]+$/.test(credentialId ?? "")) {
    throw Error("Expected the Woodland workflow export and an n8n Header Auth credential ID");
  }
  const candidate = structuredClone(workflow);
  const webhook = candidate.nodes.find(node => node.name === "Webhook" && node.type === "n8n-nodes-base.webhook");
  const normalize = candidate.nodes.find(node => node.name === "Normalize Incoming Text" && node.type === "n8n-nodes-base.code");
  const webhookCount = candidate.nodes.filter(node => node.type === "n8n-nodes-base.webhook").length;
  const anchor = '  const isGroup = remoteJid.endsWith("@g.us");';
  if (webhookCount !== 1 || webhook?.parameters.httpMethod !== "POST" ||
      !normalize?.parameters?.jsCode?.includes(anchor) ||
      normalize.parameters.jsCode.split(anchor).length !== 2) {
    throw Error("Expected Woodland webhook and normalizer shape. Review the export against the published version.");
  }
  webhook.parameters.authentication = "headerAuth";
  webhook.credentials = { ...webhook.credentials, httpHeaderAuth: { id: credentialId, name: "Woodland Evolution Webhook" } };
  normalize.parameters.jsCode = normalize.parameters.jsCode.replace(anchor, [
    '  if (body.instance !== "Woodland") continue;',
    '  if (!/^([1-9][0-9]{6,14}@s[.]whatsapp[.]net|[0-9]{1,30}@lid)$/.test(remoteJid)) continue;',
    anchor,
  ].join("\n"));
  candidate.settings = {
    ...candidate.settings,
    saveDataSuccessExecution: "none",
    saveDataErrorExecution: "none",
    saveManualExecutions: false,
    saveExecutionProgress: false,
  };
  // Keep the candidate disabled if it is imported for inspection.
  candidate.active = false;
  return candidate;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output, credentialId] = process.argv.slice(2);
  if (!input || !output || !credentialId) {
    throw Error("Usage: node prepare-pilot-workflow.mjs <published-export.json> <inactive-candidate.json> <credential-id>");
  }
  const candidate = preparePilotWorkflow(JSON.parse(await readFile(input, "utf8")), credentialId);
  await writeFile(output, JSON.stringify(candidate, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}
