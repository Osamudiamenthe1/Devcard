import { NextResponse } from "next/server";

export const runtime = "edge";

const CACHE_TTL_SECONDS = 60 * 60 * 24 * 7;
const FETCH_TIMEOUT_MS = 6000;
const MAX_HTML_BYTES = 200 * 1024;

const COMMON_ICON_PATHS = [
  "/favicon.ico",
  "/favicon.png",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/apple-touch-icon-precomposed.png",
] as const;

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
  Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
};

type IconCandidate = { url: string; priority: number };

function isValidDomain(domain: string): boolean {
  return /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(domain);
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
): Promise<Response | null> {
  try {
    return await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

function rejectHtml(bytes: Uint8Array): boolean {
  const head = new TextDecoder()
    .decode(bytes.slice(0, 64))
    .trimStart()
    .toLowerCase();
  return head.startsWith("<!doctype") || head.startsWith("<html");
}

function sniffContentType(bytes: Uint8Array, fallback: string): string {
  if (bytes.length >= 4) {
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return "image/png";
    }
    if (
      bytes[0] === 0x00 &&
      bytes[1] === 0x00 &&
      bytes[2] === 0x01 &&
      bytes[3] === 0x00
    ) {
      return "image/x-icon";
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      return "image/jpeg";
    }
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46
    ) {
      if (
        bytes.length >= 12 &&
        String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === "WEBP"
      ) {
        return "image/webp";
      }
    }
    const head = new TextDecoder()
      .decode(bytes.slice(0, 16))
      .trim()
      .toLowerCase();
    if (head.startsWith("<?xml") || head.startsWith("<svg")) {
      return "image/svg+xml";
    }
  }
  return fallback;
}

async function tryFetchIcon(
  url: string,
): Promise<{ buffer: ArrayBuffer; contentType: string } | null> {
  const response = await fetchWithTimeout(url, {
    cache: "force-cache",
    next: { revalidate: CACHE_TTL_SECONDS },
    headers: BROWSER_HEADERS,
  });
  if (!response || !response.ok) return null;

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength === 0) return null;

  const bytes = new Uint8Array(arrayBuffer);
  if (rejectHtml(bytes)) return null;

  const declared = response.headers.get("content-type") ?? "image/x-icon";
  const contentType = sniffContentType(bytes, declared);
  if (contentType.includes("text/html")) return null;

  return { buffer: arrayBuffer, contentType };
}

async function fetchHomepageHtml(domain: string): Promise<string | null> {
  const response = await fetchWithTimeout(`https://${domain}/`, {
    cache: "force-cache",
    next: { revalidate: CACHE_TTL_SECONDS },
    headers: { ...BROWSER_HEADERS, Accept: "text/html,*/*;q=0.8" },
  });
  if (!response || !response.ok) return null;

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("html")) return null;

  const reader = response.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_HTML_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  try {
    await reader.cancel();
  } catch {
    /* noop */
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function parseIconsFromHtml(html: string, baseUrl: string): IconCandidate[] {
  const candidates: IconCandidate[] = [];
  const linkRegex =
    /<link\s+[^>]*?rel\s*=\s*["']([^"']*(?:icon|apple-touch-icon)[^"']*)["'][^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = linkRegex.exec(html)) !== null) {
    const rel = match[1].toLowerCase();
    const hrefMatch = match[0].match(/href\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;

    const href = hrefMatch[1].trim();
    let priority = 10;

    if (rel.includes("apple-touch-icon")) priority = 30;
    else if (rel.includes("icon")) priority = 20;

    if (href.startsWith("data:")) {
      candidates.push({ url: href, priority: priority - 1 });
      continue;
    }

    try {
      const resolved = new URL(href, baseUrl).href;
      candidates.push({ url: resolved, priority });
    } catch {
      /* skip malformed */
    }
  }

  return candidates.sort((a, b) => b.priority - a.priority);
}

function decodeDataUri(
  dataUri: string,
): { buffer: ArrayBuffer; contentType: string } | null {
const match = dataUri.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/);  if (!match) return null;

  const contentType = match[1] || "image/png";
  const isBase64 = Boolean(match[2]);
  const payload = match[3];

  try {
    if (isBase64) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return { buffer: bytes.buffer, contentType };
    }
    const decoded = decodeURIComponent(payload);
    return { buffer: new TextEncoder().encode(decoded).buffer, contentType };
  } catch {
    return null;
  }
}

function successResponse(
  buffer: ArrayBuffer,
  contentType: string,
): NextResponse {
  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": `public, s-maxage=${CACHE_TTL_SECONDS}, max-age=${CACHE_TTL_SECONDS}, immutable`,
    },
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const domain = searchParams.get("domain");

  if (!domain || !isValidDomain(domain)) {
    return new NextResponse("Invalid domain parameter", { status: 400 });
  }

  // Stage 1 — common well-known paths
  for (const path of COMMON_ICON_PATHS) {
    const result = await tryFetchIcon(`https://${domain}${path}`);
    if (result) return successResponse(result.buffer, result.contentType);
  }

  // Stage 2 — parse the homepage for declared <link rel="icon"> tags
  const html = await fetchHomepageHtml(domain);
  if (html) {
    const candidates = parseIconsFromHtml(html, `https://${domain}/`);

    for (const candidate of candidates) {
      // Stage 2a — inline data: URI (base64 or URL-encoded SVG)
      if (candidate.url.startsWith("data:")) {
        const decoded = decodeDataUri(candidate.url);
        if (decoded)
          return successResponse(decoded.buffer, decoded.contentType);
        continue;
      }

      // Stage 2b — external icon URL declared in the HTML
      const result = await tryFetchIcon(candidate.url);
      if (result) return successResponse(result.buffer, result.contentType);
    }
  }

  // Stage 3 — give up. The client's Blocks fallback takes over.
  return new NextResponse("No favicon found", { status: 404 });
}
