import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEFAULT_MODEL = 'gemini-2.5-flash';
/** A recommendation that waits longer than this isn't worth waiting for —
 * callers fall back to local matching instead. */
const REQUEST_TIMEOUT_MS = 8_000;

/**
 * Thin client for Gemini's `generateContent` REST endpoint — plain `fetch`,
 * no SDK, since one structured-JSON call is all this app needs.
 *
 * Optional by design, same stance as `StorageService` with R2: when
 * `GEMINI_API_KEY` is blank every call returns `null` and the caller uses its
 * non-AI path. A failed or slow call also returns `null` (and logs), never
 * throws — AI here only ever improves a ranking, it must not be able to break
 * a page.
 */
@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);
  private readonly apiKey: string | null;
  private readonly model: string;

  constructor(config: ConfigService) {
    this.apiKey = config.get<string>('GEMINI_API_KEY') || null;
    this.model = config.get<string>('GEMINI_MODEL') || DEFAULT_MODEL;
    if (!this.apiKey) {
      this.logger.warn('GEMINI_API_KEY is not set — job matching falls back to local rules.');
    }
  }

  get isConfigured(): boolean {
    return this.apiKey !== null;
  }

  /**
   * Asks for a JSON response constrained to `responseSchema` (Gemini's
   * OpenAPI-subset schema) and returns it parsed. `temperature: 0` because
   * every caller wants the same answer for the same input — that's also what
   * makes the callers' caches valid.
   */
  async generateJson<T>(prompt: string, responseSchema: object): Promise<T | null> {
    if (!this.apiKey) return null;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema,
            // A ranking needs no deliberation; thinking only adds latency.
            // Only Flash models accept a zero budget (Pro rejects it).
            ...(this.model.includes('flash') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        this.logger.warn(`Gemini ${this.model} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
        return null;
      }
      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('');
      return text ? (JSON.parse(text) as T) : null;
    } catch (error) {
      this.logger.warn(`Gemini call failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
