import type { NextRequest } from "next/server";

export const DEFAULT_MAX_JSON_BODY_BYTES = 65_536; // 64 KB
export const MODEL_UPLOAD_MAX_JSON_BODY_BYTES = 262_144; // 256 KB
export const DEFAULT_MAX_JSON_NESTING_DEPTH = 16;

export class PayloadTooLargeError extends Error {
  readonly code = "PAYLOAD_TOO_LARGE";
  readonly status = 413;
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`Request body exceeds maximum allowed size of ${maxBytes} bytes.`);
    this.name = "PayloadTooLargeError";
    this.maxBytes = maxBytes;
  }
}

export class InvalidJsonDepthError extends Error {
  readonly code = "PAYLOAD_DEPTH_EXCEEDED";
  readonly status = 400;
  readonly maxDepth: number;

  constructor(maxDepth: number) {
    super(`JSON payload nesting depth exceeds maximum allowed depth of ${maxDepth}.`);
    this.name = "InvalidJsonDepthError";
    this.maxDepth = maxDepth;
  }
}

/**
 * Scans raw JSON text outside string literals to enforce a strict nesting depth cap
 * before JSON.parse recurses into deeply nested object/array structures.
 */
export function assertJsonNestingDepth(rawJson: string, maxDepth: number): void {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < rawJson.length; i += 1) {
    const ch = rawJson.charCodeAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === 92 /* '\\' */) {
        escaped = true;
      } else if (ch === 34 /* '"' */) {
        inString = false;
      }
      continue;
    }

    if (ch === 34 /* '"' */) {
      inString = true;
    } else if (ch === 123 /* '{' */ || ch === 91 /* '[' */) {
      depth += 1;
      if (depth > maxDepth) {
        throw new InvalidJsonDepthError(maxDepth);
      }
    } else if (ch === 125 /* '}' */ || ch === 93 /* ']' */) {
      if (depth > 0) depth -= 1;
    }
  }
}

/**
 * Reads and parses a JSON request body with strict byte-size and nesting-depth caps.
 * Enforces byte limits directly on the incoming stream (so chunked/missing Content-Length
 * cannot bypass the limit).
 */
export async function readBoundedJsonBody<T = unknown>(
  request: Pick<NextRequest, "headers" | "body" | "text">,
  options?: {
    maxBytes?: number;
    maxDepth?: number;
    allowEmptyObject?: boolean;
  }
): Promise<T> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_JSON_NESTING_DEPTH;

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  let rawText: string;
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new PayloadTooLargeError(maxBytes);
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    rawText = Buffer.concat(chunks, totalBytes).toString("utf8");
  } else {
    rawText = await request.text();
    if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  if (rawText.trim().length === 0) {
    if (options?.allowEmptyObject) {
      return {} as T;
    }
    throw new SyntaxError("Empty JSON request body");
  }

  assertJsonNestingDepth(rawText, maxDepth);
  return JSON.parse(rawText) as T;
}
