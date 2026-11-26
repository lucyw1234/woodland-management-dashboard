import { importPKCS8, SignJWT } from "npm:jose@5.10.0";

const tokenUrl = "https://oauth2.googleapis.com/token";
const maxBytes = 5 * 1024 * 1024;
const mimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

export function approvedFolder(user: {userId:string;role:string}, folder: string, legacyFolder: string) {
  if (!["owner","manager"].includes(user.role)) return false;
  const grants: Record<string,string[]> = JSON.parse(Deno.env.get("WOODLAND_DRIVE_FOLDER_GRANTS") || "{}");
  return folder === legacyFolder ||
    (Array.isArray(grants[user.userId]) && grants[user.userId].includes(folder));
}

export async function getDriveToken() {
  const {client_email,private_key} = JSON.parse(Deno.env.get("WOODLAND_DRIVE_SERVICE_ACCOUNT") || "{}");
  if (!client_email || !private_key) throw Error("Authorized Google Drive access is not configured");
  const signingKey = await importPKCS8(private_key, "RS256");
  const assertion = await new SignJWT({scope:"https://www.googleapis.com/auth/drive.readonly"})
    .setProtectedHeader({alg:"RS256"}).setIssuer(client_email).setAudience(tokenUrl)
    .setIssuedAt().setExpirationTime("5m").sign(signingKey);
  const response = await fetch(tokenUrl,{
    method:"POST",
    body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion}),
    redirect:"error",signal:AbortSignal.timeout(12000)
  });
  if (!response.ok) throw Error("Authorized Google Drive token request failed");
  const {access_token} = await response.json();
  if (typeof access_token !== "string") throw Error("Google Drive access token unavailable");
  return access_token;
}

export async function fetchDrivePhoto(id: string, folder: string, token: string, signal: AbortSignal) {
  if (!/^[A-Za-z0-9_-]{15,120}$/.test(id)) throw Error("Invalid Drive file ID");
  const url = new URL("https://www.googleapis.com/drive/v3/files/" + id);
  url.searchParams.set("supportsAllDrives","true");
  url.searchParams.set("fields","parents,mimeType,size,trashed,capabilities(canDownload)");
  const settings = {headers:{Authorization:"Bearer "+token},redirect:"error" as const,signal};
  const meta = await fetch(url,settings);
  if (!meta.ok) throw Error("Drive metadata unavailable for this file");
  const item = await meta.json();
  if (item.trashed || !item.parents?.includes(folder) || !item.capabilities?.canDownload ||
      !mimeTypes.has(item.mimeType) || !(Number(item.size)>0 && Number(item.size)<=maxBytes)) {
    throw Error("File must be a downloadable JPEG, PNG or WebP inside the approved folder");
  }
  url.searchParams.delete("fields");
  url.searchParams.set("alt","media");
  const response = await fetch(url,settings);
  if (!response.ok || !response.body) throw Error("Authenticated Drive download failed");
  const reader = response.body.getReader();
  const buffer = new Uint8Array(maxBytes);
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (size + value.length > maxBytes) throw Error("Drive photo exceeds 5 MB");
      buffer.set(value,size);
      size += value.length;
    }
  } finally { await reader.cancel().catch(()=>{}); }
  return {bytes:buffer.subarray(0,size),mime:item.mimeType};
}
