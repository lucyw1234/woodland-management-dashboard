import http from "node:http";
import { generateKeyPairSync, privateDecrypt, createDecipheriv, constants } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";

const dir = process.env.RUNNER_TEMP;
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
let accepted = false;
const receiver = http.createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/sample" || accepted) {
    res.writeHead(404).end();
    return;
  }
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 39 * 1024 * 1024) throw Error();
      chunks.push(chunk);
    }
    const envelope = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const bytes = name => Buffer.from(envelope[name], "base64");
    const key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, bytes("key"));
    const decipher = createDecipheriv("aes-256-gcm", key, bytes("iv"));
    decipher.setAuthTag(bytes("tag"));
    const plain = Buffer.concat([decipher.update(bytes("body")), decipher.final()]);
    const input = JSON.parse(plain.toString("utf8"));
    if (accepted || input.photos?.length !== 4 || input.review?.unique_photos !== 3) throw Error();
    accepted = true;
    await writeFile(join(dir, "woodland-sample.json"), plain, { mode: 0o600, flag: "wx" });
    res.writeHead(204).end();
    setTimeout(() => process.exit(0), 500).unref();
  } catch {
    res.writeHead(400).end();
  }
});
receiver.requestTimeout = 30000;
await new Promise(resolve => receiver.listen(17593, "127.0.0.1", resolve));
const tunnel = spawn(join(dir, "cloudflared"), ["tunnel", "--url", "http://127.0.0.1:17593", "--protocol", "http2", "--no-autoupdate"], { stdio: ["ignore", "ignore", "pipe"] });
tunnel.stderr.on("data", chunk => {
  const url = chunk.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
  if (url) void writeFile(join(dir, "woodland-rendezvous.json"), JSON.stringify({ url, publicKey: publicKey.export({ type:"spki", format:"pem" }) }), { flag:"wx" }).catch(() => {});
});
tunnel.once("exit", () => process.exit(1));
process.on("exit", () => tunnel.kill());
setTimeout(() => process.exit(2), 240000).unref();