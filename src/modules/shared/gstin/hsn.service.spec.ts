import { BusinessException } from '@/common/exceptions/business.exception';
import { GstinService } from './gstin.service';
import { HsnService } from './hsn.service';

function jsonResponse(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(),
    json: async () => body,
  } as unknown as Response;
}

describe('HsnService', () => {
  const gstin = { assertCompanyEnabled: jest.fn().mockResolvedValue(undefined) };
  let service: HsnService;
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    process.env.GSTIN_API_KEY = 'test-key';
    service = new HsnService(gstin as unknown as GstinService);
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
    jest.clearAllMocks();
  });

  it('searches goods codes only and caches the result', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        results: [
          { code: '73181500', kind: 'hsn', description: 'Other screws and bolts', digits: 8 },
          { code: '998713', kind: 'sac', description: 'Repair services', digits: 6 },
        ],
      }),
    );

    const first = await service.search('1', { q: 'bolt', limit: 20 });
    const second = await service.search('1', { q: 'BOLT', limit: 20 });

    expect(first.results).toEqual([
      { code: '73181500', description: 'Other screws and bolts', digits: 8 },
    ]);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe('/v1/hsn/search');
    expect(url.searchParams.get('kind')).toBe('hsn');
    expect(fetchMock.mock.calls[0][1].headers['x-api-key']).toBe('test-key');
  });

  it('looks up a code with its hierarchy', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        code: '7318',
        kind: 'hsn',
        description: 'Screws, bolts, nuts',
        digits: 4,
        hierarchy: [{ code: '73', kind: 'hsn', description: 'Articles of iron or steel', digits: 2 }],
      }),
    );

    const result = await service.lookup('1', '7318');
    expect(result).toEqual({
      code: '7318',
      description: 'Screws, bolts, nuts',
      digits: 4,
      hierarchy: [{ code: '73', description: 'Articles of iron or steel', digits: 2 }],
    });
  });

  it('rejects SAC codes and malformed codes', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { success: true, code: '998713', kind: 'sac', description: 'x', digits: 6 }),
    );
    await expect(service.lookup('1', '998713')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'HSN_NOT_GOODS_CODE' }),
    });
    await expect(service.lookup('1', '12a')).rejects.toBeInstanceOf(BusinessException);
  });

  it('maps 403 paid_account_required and 404', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(403, { success: false, code: 'paid_account_required', error: 'paid only' }),
    );
    await expect(service.lookup('1', '8481')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'HSN_PAID_ACCOUNT_REQUIRED' }),
    });

    fetchMock.mockResolvedValueOnce(jsonResponse(404, { success: false, error: 'not found' }));
    await expect(service.lookup('1', '99999999')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'HSN_NOT_FOUND' }),
    });
  });
});
