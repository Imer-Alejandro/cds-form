import { randomUUID } from "crypto";

const GRAPH_API = "https://graph.microsoft.com/v1.0";
const SIGNATURES_FOLDER = "Firmas";
const MAX_SIGNATURE_BYTES = 1024 * 1024;

interface GraphErrorBody {
  error?: {
    code?: string;
    message?: string;
  };
}

interface GraphDriveItem {
  id: string;
  webUrl?: string;
}

interface AccessToken {
  value: string;
  expiresAt: number;
}

export interface UploadedSignature {
  id: string;
  url: string;
  fileName: string;
}

export class SharePointIntegrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SharePointIntegrationError";
  }
}

export class SignatureValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignatureValidationError";
  }
}

class GraphRequestError extends SharePointIntegrationError {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "GraphRequestError";
  }
}

let cachedToken: AccessToken | null = null;

function requiredEnvironmentValue(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new SharePointIntegrationError(`Falta configurar la variable de entorno ${name}.`);
  }
  return value;
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }

  const tenantId = requiredEnvironmentValue("ONEDRIVE_TENANT_ID");
  const clientId = requiredEnvironmentValue("ONEDRIVE_CLIENT_ID");
  const clientSecret = requiredEnvironmentValue("ONEDRIVE_CLIENT_SECRET");
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
    cache: "no-store",
  });

  const data = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!response.ok || !data.access_token) {
    throw new SharePointIntegrationError("Microsoft no autorizó el acceso a SharePoint. Verifica la aplicación y sus permisos.");
  }

  cachedToken = {
    value: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
  return cachedToken.value;
}

async function graphRequest<T>(
  path: string,
  token: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(`${GRAPH_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });

  const data = response.status === 204
    ? null
    : await response.json().catch(() => null);
  if (!response.ok) {
    const error = data as GraphErrorBody | null;
    const detail = error?.error?.code ? ` (${error.error.code})` : "";
    throw new GraphRequestError(
      `SharePoint rechazó la operación${detail}. Verifica los permisos Sites.ReadWrite.All o Sites.Selected de la aplicación.`,
      response.status
    );
  }
  return data as T;
}

async function getSiteId(token: string): Promise<string> {
  const configuredUrl = requiredEnvironmentValue("SHAREPOINT_SITE_URL");
  let siteUrl: URL;
  try {
    siteUrl = new URL(configuredUrl);
  } catch {
    throw new SharePointIntegrationError("SHAREPOINT_SITE_URL debe ser una URL válida de SharePoint.");
  }

  if (
    siteUrl.protocol !== "https:" ||
    !siteUrl.hostname.toLowerCase().endsWith(".sharepoint.com") ||
    siteUrl.pathname === "/" ||
    siteUrl.search ||
    siteUrl.hash
  ) {
    throw new SharePointIntegrationError("SHAREPOINT_SITE_URL debe apuntar a un sitio HTTPS de SharePoint.");
  }

  const relativePath = siteUrl.pathname
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  const site = await graphRequest<{ id: string }>(
    `/sites/${siteUrl.hostname}:/${relativePath}`,
    token
  );
  return site.id;
}

async function getSignaturesFolderId(siteId: string, token: string): Promise<string> {
  const sitePath = `/sites/${encodeURIComponent(siteId)}`;
  try {
    const folder = await graphRequest<GraphDriveItem>(
      `${sitePath}/drive/root:/${SIGNATURES_FOLDER}`,
      token
    );
    return folder.id;
  } catch (error) {
    if (!(error instanceof GraphRequestError) || error.status !== 404) throw error;
  }

  try {
    const folder = await graphRequest<GraphDriveItem>(
      `${sitePath}/drive/root/children`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          name: SIGNATURES_FOLDER,
          folder: {},
          "@microsoft.graph.conflictBehavior": "fail",
        }),
      }
    );
    return folder.id;
  } catch (error) {
    if (!(error instanceof GraphRequestError) || error.status !== 409) throw error;
    const folder = await graphRequest<GraphDriveItem>(
      `${sitePath}/drive/root:/${SIGNATURES_FOLDER}`,
      token
    );
    return folder.id;
  }
}

function makeSafeFileName(name: string): string {
  const normalized = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return normalized || "firmante";
}

export async function uploadSurveySignature({
  name,
  imageData,
  surveyId,
  responseId,
}: {
  name: unknown;
  imageData: unknown;
  surveyId: string;
  responseId: string;
}): Promise<UploadedSignature> {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 120) {
    throw new SignatureValidationError("Escribe un nombre válido para identificar la firma.");
  }
  if (typeof imageData !== "string") {
    throw new SignatureValidationError("La firma es obligatoria.");
  }

  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(imageData);
  if (!match) {
    throw new SignatureValidationError("La firma debe ser una imagen PNG válida.");
  }
  if (match[1].length > Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3)) {
    throw new SignatureValidationError("La imagen de la firma está vacía, es inválida o supera 1 MB.");
  }

  const image = Buffer.from(match[1], "base64");
  if (
    image.length === 0 ||
    image.length > MAX_SIGNATURE_BYTES ||
    image.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
  ) {
    throw new SignatureValidationError("La imagen de la firma está vacía, es inválida o supera 1 MB.");
  }

  const token = await getAccessToken();
  const siteId = await getSiteId(token);
  const folderId = await getSignaturesFolderId(siteId, token);
  const safeSurveyId = surveyId.replace(/[^\w-]/g, "").slice(0, 64);
  const safeResponseId = responseId.replace(/[^\w-]/g, "").slice(0, 64);
  const fileName = `${makeSafeFileName(name.trim())}_${safeSurveyId}_${safeResponseId}_${randomUUID()}.png`;
  const sitePath = `/sites/${encodeURIComponent(siteId)}`;
  const item = await graphRequest<GraphDriveItem>(
    `${sitePath}/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/content`,
    token,
    {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: image,
    }
  );

  if (!item.id || !item.webUrl) {
    throw new SharePointIntegrationError("SharePoint guardó la firma, pero no devolvió el enlace para consultarla.");
  }

  return { id: item.id, url: item.webUrl, fileName };
}

export async function deleteSurveySignature(itemId: string): Promise<void> {
  const token = await getAccessToken();
  const siteId = await getSiteId(token);
  await graphRequest<null>(
    `/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(itemId)}`,
    token,
    { method: "DELETE" }
  );
}
