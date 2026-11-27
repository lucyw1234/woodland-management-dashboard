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

async function listedDirectChild(id: string, folder: string, name: string, settings: RequestInit) {
  const api = "https://www.googleapis.com/drive/v3/files";
  const folderQuery = new URLSearchParams({supportsAllDrives:"true",fields:"id,mimeType,trashed,driveId"});
  const folderResponse = await fetch(api+"/"+folder+"?"+folderQuery,settings);
  if (!folderResponse.ok) return false;
  const source = await folderResponse.json();
  if (source.id !== folder || source.trashed === true || source.mimeType !== "application/vnd.google-apps.folder") return false;

  const escapedName = name.replaceAll("\\","\\\\").replaceAll("'","\\'");
  const query = new URLSearchParams({
    q:"'"+folder+"' in parents and trashed = false and name = '"+escapedName+"'",
    fields:"nextPageToken,incompleteSearch,files(id)", pageSize:"100",
    supportsAllDrives:"true", includeItemsFromAllDrives:"true", corpora:source.driveId?"drive":"user",
  });
  if (source.driveId) query.set("driveId",source.driveId);
  for (let page=0;page<10;page++) {
    const response = await fetch(api+"?"+query,settings);
    if (!response.ok) return false;
    const listing = await response.json();
    if (listing.incompleteSearch === true || !Array.isArray(listing.files)) return false;
    if (listing.files.some((entry: {id?: string}) => entry?.id === id)) return true;
    if (typeof listing.nextPageToken !== "string" || !listing.nextPageToken) return false;
    query.set("pageToken",listing.nextPageToken);
  }
  return false;
}

export async function fetchDrivePhoto(id: string, folder: string, token: string, signal: AbortSignal) {
  if (!/^[A-Za-z0-9_-]{15,120}$/.test(id)) throw Error("Invalid Drive file ID");
  if (!/^[A-Za-z0-9_-]{15,120}$/.test(folder)) throw Error("Invalid Drive folder ID");
  const url = new URL("https://www.googleapis.com/drive/v3/files/" + id);
  url.searchParams.set("supportsAllDrives","true");
  url.searchParams.set("fields","id,name,parents,mimeType,size,trashed,capabilities(canDownload)");
  const settings = {headers:{Authorization:"Bearer "+token},redirect:"error" as const,signal};
  const meta = await fetch(url,settings);
  if (!meta.ok) throw Error("Drive metadata unavailable for this file");
  const item = await meta.json();
  const rejected = "File must be a downloadable JPEG, PNG or WebP inside the approved folder";
  if (item.id !== id || item.trashed || item.capabilities?.canDownload !== true ||
      !mimeTypes.has(item.mimeType) || !(Number(item.size)>0 && Number(item.size)<=maxBytes)) throw Error(rejected);
  if (item.parents === undefined) {
    if (typeof item.name !== "string" || !await listedDirectChild(id,folder,item.name,settings).catch(()=>false)) {
      throw Error(rejected);
    }
  } else if (!Array.isArray(item.parents) || !item.parents.includes(folder)) {
    throw Error(rejected);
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
