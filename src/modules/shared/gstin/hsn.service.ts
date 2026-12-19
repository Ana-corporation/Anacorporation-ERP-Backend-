import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { BusinessException } from '@/common/exceptions/business.exception';
import { GSTIN_API_BASE_URL } from './gstin.constants';
import { GstinService } from './gstin.service';
import { HsnSearchQueryDto } from './dto/hsn.dto';

export interface HsnCodeRow {
  code: string;
  description: string;
  digits: number;
}

export interface HsnLookupResult extends HsnCodeRow {
  hierarchy: HsnCodeRow[];
}

interface HsnApiRow {
  code?: string;
  kind?: string;
  description?: string;
  digits?: number;
}

interface HsnApiEnvelope extends HsnApiRow {
  success?: boolean;
  error?: string;
  fix?: string;
  results?: HsnApiRow[];
  hierarchy?: HsnApiRow[];
}

const HSN_CODE_PATTERN = /^\d{2,8}$/;
/** The HSN master is a static government list; caching saves credits (1 per found lookup/search). */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;

@Injectable()
export class HsnService {
  private readonly logger = new Logger(HsnService.name);
  private readonly cache = new Map<string, { expiresAt: number; value: unknown }>();

  constructor(private readonly gstinService: GstinService) {}

  async search(companyId: string, query: HsnSearchQueryDto): Promise<{ results: HsnCodeRow[] }> {
    await this.gstinService.assertCompanyEnabled(companyId);
    const q = query.q.trim();
    const limit = query.limit ?? 20;
    const cacheKey = `search:${q.toLowerCase()}:${limit}`;
    const cached = this.fromCache<{ results: HsnCodeRow[] }>(cacheKey);
    if (cached) return cached;

    const url = new URL(`${GSTIN_API_BASE_URL}/v1/hsn/search`);
    url.searchParams.set('q', q);
    url.searchParams.set('kind', 'hsn');
    url.searchParams.set('limit', String(limit));

    const body = await this.request(url);
    const results = (body.results ?? [])
      .filter((r) => (r.kind ?? 'hsn') === 'hsn' && r.code)
      .map(toRow);
    const value = { results };
    this.toCache(cacheKey, value);
    return value;
  }

  async lookup(companyId: string, rawCode: string): Promise<HsnLookupResult> {
    await this.gstinService.assertCompanyEnabled(companyId);
    const code = String(rawCode ?? '').trim();
    if (!HSN_CODE_PATTERN.test(code)) {
      throw new BusinessException(
        'HSN code must be 2 to 8 digits',
        HttpStatus.BAD_REQUEST,
        [{ field: 'code', message: 'HSN code must be 2 to 8 digits' }],
        'HSN_INVALID_CODE',
      );
    }
    const cacheKey = `code:${code}`;
    const cached = this.fromCache<HsnLookupResult>(cacheKey);
    if (cached) return cached;

    const body = await this.request(new URL(`${GSTIN_API_BASE_URL}/v1/hsn/${code}`));
    if (body.kind && body.kind !== 'hsn') {
      throw new BusinessException(
        `${code} is a SAC (services) code, not an HSN code`,
        HttpStatus.BAD_REQUEST,
        [{ field: 'code', message: 'Use an HSN (goods) code' }],
        'HSN_NOT_GOODS_CODE',
      );
    }
    const value: HsnLookupResult = {
      ...toRow(body),
      hierarchy: (body.hierarchy ?? []).map(toRow),
    };
    this.toCache(cacheKey, value);
    return value;
  }

  private async request(url: URL): Promise<HsnApiEnvelope> {
    const apiKey = String(process.env.GSTIN_API_KEY || '').trim();
    if (!apiKey) {
      throw new BusinessException(
        'HSN lookup is not configured (GSTIN_API_KEY missing)',
        HttpStatus.SERVICE_UNAVAILABLE,
        undefined,
        'GSTIN_API_NOT_CONFIGURED',
      );
    }

    const maxAttempts = 3;
    let attempt = 0;
    while (attempt < maxAttempts) {
      try {
        const response = await fetch(url, {
          method: 'GET',
          headers: { 'x-api-key': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        });
        const status = response.status;
        // On errors `code` carries the error code (e.g. paid_account_required), not an HSN code.
        let body: HsnApiEnvelope = {};
        try {
          body = (await response.json()) as HsnApiEnvelope;
        } catch {
          body = {};
        }

        if (status === 429 || status === 502) {
          if (attempt < maxAttempts - 1) {
            attempt += 1;
            const retryAfter = Number(response.headers.get('retry-after'));
            const backoff =
              Number.isFinite(retryAfter) && retryAfter > 0
                ? Math.min(retryAfter, 60) * 1000
                : 2 ** attempt * 1000;
            this.logger.warn(`HSN API ${status}; retry ${attempt}/${maxAttempts - 1} in ${backoff}ms`);
            await new Promise((r) => setTimeout(r, backoff));
            continue;
          }
          throw new BusinessException(
            'HSN lookup service is busy. Try again shortly.',
            HttpStatus.BAD_GATEWAY,
            undefined,
            status === 429 ? 'HSN_RATE_LIMITED' : 'HSN_UPSTREAM_TIMEOUT',
          );
        }

        if (status === 404) {
          throw new BusinessException(
            'HSN code not found in the GST HSN master',
            HttpStatus.NOT_FOUND,
            [{ field: 'code', message: 'HSN code not found' }],
            'HSN_NOT_FOUND',
          );
        }
        if (status === 400) {
          throw new BusinessException(
            body.error || 'Invalid HSN request',
            HttpStatus.BAD_REQUEST,
            undefined,
            'HSN_BAD_REQUEST',
          );
        }
        if (status === 401) {
          throw new BusinessException(
            'HSN API unauthorized — check GSTIN_API_KEY',
            HttpStatus.SERVICE_UNAVAILABLE,
            undefined,
            'GSTIN_UNAUTHORIZED',
          );
        }
        if (status === 402) {
          throw new BusinessException(
            'gstinapi.in credits exhausted — recharge the balance',
            HttpStatus.PAYMENT_REQUIRED,
            undefined,
            'GSTIN_CREDITS_EXHAUSTED',
          );
        }
        if (status === 403) {
          const paidRequired = body.code === 'paid_account_required';
          throw new BusinessException(
            paidRequired
              ? 'HSN lookup needs a paid gstinapi.in account — buy any credit pack'
              : 'gstinapi.in account forbidden / deactivated',
            HttpStatus.FORBIDDEN,
            undefined,
            paidRequired ? 'HSN_PAID_ACCOUNT_REQUIRED' : 'GSTIN_FORBIDDEN',
          );
        }
        if (!response.ok || body.success === false) {
          throw new BusinessException(
            body.error || `HSN lookup failed (${status})`,
            HttpStatus.BAD_GATEWAY,
            undefined,
            'HSN_LOOKUP_FAILED',
          );
        }
        return body;
      } catch (err) {
        if (err instanceof BusinessException) throw err;
        attempt += 1;
        if (attempt >= maxAttempts) {
          this.logger.error(`HSN lookup network failure: ${(err as Error).message}`);
          throw new BusinessException(
            'Unable to reach HSN lookup service',
            HttpStatus.BAD_GATEWAY,
            undefined,
            'HSN_NETWORK_ERROR',
          );
        }
        await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
      }
    }

    throw new BusinessException(
      'Exceeded maximum HSN lookup retries',
      HttpStatus.BAD_GATEWAY,
      undefined,
      'HSN_RETRY_EXHAUSTED',
    );
  }

  private fromCache<T>(key: string): T | undefined {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt < Date.now()) {
      this.cache.delete(key);
      return undefined;
    }
    return hit.value as T;
  }

  private toCache(key: string, value: unknown) {
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
  }
}

function toRow(r: HsnApiRow): HsnCodeRow {
  const code = String(r.code ?? '');
  return {
    code,
    description: String(r.description ?? ''),
    digits: typeof r.digits === 'number' ? r.digits : code.length,
  };
}
