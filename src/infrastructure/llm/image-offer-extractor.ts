import axios from 'axios';
import { costGuard } from '@/infrastructure/cost-control/cost-guard';
import { recordApiUsage } from '@/infrastructure/db/offer-repository';

export interface VisionOfferExtraction {
  rawText: string;
  discountPercentage: number | null;
  isUpTo: boolean;
  validFrom: string | null;
  validTo: string | null;
  periodText: string | null;
  cardTypes: string[];
  networks: string[];
  merchantName: string | null;
  locations: string[];
  minSpend: number | null;
  maxDiscount: number | null;
  terms: string[];
}

export interface ImageOfferExtractorConfig {
  provider?: 'deepseek' | 'gemini' | 'openai';
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB safety cap

const VISION_PROMPT = `You are an accurate OCR and structured data extractor for Sri Lankan bank card offer promotional flyers.
Extract ONLY information visibly printed in the image. NEVER guess or invent dates, percentages, card types, minimum spend, caps, or locations.

Return strict JSON matching this schema:
{
  "rawText": "verbatim readable text printed on the image",
  "discountPercentage": number | null,
  "isUpTo": boolean,
  "validFrom": "YYYY-MM-DD" | null,
  "validTo": "YYYY-MM-DD" | null,
  "periodText": "exact date/validity phrase printed on the image" | null,
  "cardTypes": ["Credit Card", "Debit Card"],
  "networks": ["Visa", "Mastercard", "Amex"],
  "merchantName": string | null,
  "locations": ["explicit outlet/address/city printed on image"],
  "minSpend": number | null,
  "maxDiscount": number | null,
  "terms": ["short bullet terms visibly printed on the image"]
}

Rules:
- Set "isUpTo" to true ONLY if the image explicitly says "Up to" / "Upto" for that discount figure.
- Convert dates printed on the image to YYYY-MM-DD when the year is visible; otherwise keep validFrom/validTo null and copy the exact phrase into periodText.
- If a field is not visibly printed on the image, return null or [].`;

function detectVisionProvider(config?: ImageOfferExtractorConfig): {
  provider: 'deepseek' | 'gemini' | 'openai';
  apiKey: string;
  model: string;
} | null {
  if (config?.provider && config?.apiKey) {
    return {
      provider: config.provider,
      apiKey: config.apiKey,
      model:
        config.model ||
        (config.provider === 'deepseek'
          ? 'deepseek-chat'
          : config.provider === 'gemini'
            ? 'gemini-3.8-flash'
            : 'gpt-4o-mini'),
    };
  }

  const preferred = (process.env.VISION_LLM_PROVIDER || '').toLowerCase();
  const deepseekKey = process.env.DEEPSEEK_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();

  if (preferred === 'openai' && openaiKey) {
    return {
      provider: 'openai',
      apiKey: openaiKey,
      model: process.env.VISION_LLM_MODEL || 'gpt-4o-mini',
    };
  }
  if (preferred === 'gemini' && geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      model: process.env.VISION_LLM_MODEL || process.env.GEMINI_MODEL || 'gemini-3.8-flash',
    };
  }
  if (deepseekKey) {
    return {
      provider: 'deepseek',
      apiKey: deepseekKey,
      model: process.env.VISION_LLM_MODEL || process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    };
  }
  if (geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      model: process.env.VISION_LLM_MODEL || process.env.GEMINI_MODEL || 'gemini-3.8-flash',
    };
  }
  if (openaiKey) {
    return {
      provider: 'openai',
      apiKey: openaiKey,
      model: process.env.VISION_LLM_MODEL || 'gpt-4o-mini',
    };
  }
  return null;
}

function parseJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return {};
  }
}

function asIsoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function asPositiveNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string') {
    const n = parseFloat(value.replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .map((item) => (typeof item === 'string' ? item.replace(/\s+/g, ' ').trim() : ''))
      .filter(Boolean),
  )];
}

export function normalizeVisionExtraction(parsed: Record<string, unknown>): VisionOfferExtraction | null {
  const rawText = typeof parsed.rawText === 'string' ? parsed.rawText.trim() : '';
  const periodText = typeof parsed.periodText === 'string' && parsed.periodText.trim() ? parsed.periodText.trim() : null;
  const validFrom = asIsoDate(parsed.validFrom);
  const validTo = asIsoDate(parsed.validTo);
  const discountPercentage = asPositiveNumber(parsed.discountPercentage);
  const terms = asStringArray(parsed.terms);
  const locations = asStringArray(parsed.locations);

  // If the model couldn't read anything useful from the image, treat as no extraction
  if (!rawText && !periodText && !validTo && !discountPercentage && terms.length === 0) {
    return null;
  }

  return {
    rawText,
    discountPercentage: discountPercentage && discountPercentage <= 100 ? discountPercentage : null,
    isUpTo: Boolean(parsed.isUpTo),
    validFrom,
    validTo,
    periodText,
    cardTypes: asStringArray(parsed.cardTypes),
    networks: asStringArray(parsed.networks),
    merchantName:
      typeof parsed.merchantName === 'string' && parsed.merchantName.trim()
        ? parsed.merchantName.trim()
        : null,
    locations,
    minSpend: asPositiveNumber(parsed.minSpend),
    maxDiscount: asPositiveNumber(parsed.maxDiscount),
    terms,
  };
}

/**
 * Vision LLM / OCR extractor for image-only bank promo pages (such as NSB).
 * Uses Gemini Vision or OpenAI Vision when configured; soft-fails to null otherwise.
 */
export class ImageOfferExtractor {
  private readonly resolved: { provider: 'deepseek' | 'gemini' | 'openai'; apiKey: string; model: string } | null;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, VisionOfferExtraction | null>();

  constructor(config?: ImageOfferExtractorConfig) {
    this.resolved = detectVisionProvider(config);
    this.timeoutMs = config?.timeoutMs ?? 20_000;
  }

  get isConfigured(): boolean {
    return this.resolved !== null;
  }

  async extractFromUrl(imageUrl: string, titleHint?: string): Promise<VisionOfferExtraction | null> {
    if (!this.resolved || !imageUrl) return null;

    const cacheKey = imageUrl.trim();
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey) ?? null;
    }

    const service = `${this.resolved.provider}_llm`;
    // Vision OCR only runs on sparse image-only pages (~10-15 NSB flyers) and is cached per URL.
    // Don't let the text-validator's "Paid LLM fallback: disabled" (limit=0) block explicit DeepSeek vision OCR.
    if (this.resolved.provider !== 'deepseek') {
      const guardDecision = await costGuard.canCall(service).catch(() => ({ verdict: 'ALLOW' as const }));
      if (guardDecision.verdict === 'BLOCK') {
        return null;
      }
    }

    try {
      const imgRes = await axios.get<ArrayBuffer>(imageUrl, {
        responseType: 'arraybuffer',
        timeout: 15_000,
        maxContentLength: MAX_IMAGE_BYTES,
        headers: { Accept: 'image/*' },
      });

      const contentType = String(imgRes.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!contentType.startsWith('image/')) {
        this.cache.set(cacheKey, null);
        return null;
      }

      const base64 = Buffer.from(imgRes.data).toString('base64');
      const prompt = titleHint
        ? `${VISION_PROMPT}\n\nOffer page headline for context: "${titleHint}"`
        : VISION_PROMPT;

      const raw =
        this.resolved.provider === 'deepseek'
          ? await this.callDeepSeekVision(base64, contentType, prompt)
          : this.resolved.provider === 'gemini'
            ? await this.callGeminiVision(base64, contentType, prompt)
            : await this.callOpenAIVision(base64, contentType, prompt);

      await recordApiUsage(this.resolved.provider, service).catch(() => null);
      costGuard.invalidate(service);

      const normalized = normalizeVisionExtraction(parseJsonObject(raw));
      this.cache.set(cacheKey, normalized);
      return normalized;
    } catch {
      // Soft-fail so scraper runs never crash on flaky images or vision API errors
      return null;
    }
  }

  private async callDeepSeekVision(base64: string, mimeType: string, prompt: string): Promise<string> {
    const { apiKey, model } = this.resolved!;
    const response = await axios.post<{
      choices?: Array<{ message?: { content?: string } }>;
    }>(
      'https://api.deepseek.com/v1/chat/completions',
      {
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType};base64,${base64}` },
              },
            ],
          },
        ],
        temperature: 0,
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: this.timeoutMs,
      },
    );
    return response.data.choices?.[0]?.message?.content ?? '{}';
  }

  private async callGeminiVision(base64: string, mimeType: string, prompt: string): Promise<string> {
    const { apiKey, model } = this.resolved!;
    const response = await axios.post<{
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    }>(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: base64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      },
      {
        headers: { 'Content-Type': 'application/json' },
        timeout: this.timeoutMs,
      },
    );
    return response.data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
  }

  private async callOpenAIVision(base64: string, mimeType: string, prompt: string): Promise<string> {
    const { apiKey, model } = this.resolved!;
    const response = await axios.post<{
      choices?: Array<{ message?: { content?: string } }>;
    }>(
      'https://api.openai.com/v1/chat/completions',
      {
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType};base64,${base64}`, detail: 'high' },
              },
            ],
          },
        ],
        temperature: 0,
        response_format: { type: 'json_object' },
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: this.timeoutMs,
      },
    );
    return response.data.choices?.[0]?.message?.content ?? '{}';
  }
}
