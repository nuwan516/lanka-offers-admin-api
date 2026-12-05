import { Request, Response, NextFunction } from 'express';
import { adminNetworkGuard } from '@/api/middleware/admin-network-guard';

describe('private admin API authorization', () => {
  const token = 'test-operator-token-with-at-least-32-characters';
  const originalToken = process.env.ADMIN_ACCESS_TOKEN;
  afterAll(() => {
    if (originalToken === undefined) delete process.env.ADMIN_ACCESS_TOKEN;
    else process.env.ADMIN_ACCESS_TOKEN = originalToken;
  });
  beforeEach(() => { process.env.ADMIN_ACCESS_TOKEN = token; });

  function check(
    method: string,
    path: string,
    opts: { supplied?: string; remoteAddress?: string; ip?: string } = {},
  ) {
    const next = jest.fn();
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const remoteAddress = opts.remoteAddress ?? '127.0.0.1';
    const req = {
      method,
      path,
      headers: opts.supplied ? { 'x-admin-token': opts.supplied } : {},
      ip: opts.ip ?? remoteAddress,
      socket: { remoteAddress },
    };
    adminNetworkGuard(req as Request, { status } as unknown as Response, next as NextFunction);
    return { next, status, json };
  }

  it.each(['GET', 'HEAD'])('allows health %s without a token', method => {
    expect(check(method, '/api/health').next).toHaveBeenCalled();
  });

  it.each(['GET', 'HEAD'])('does not treat legacy public engagement paths as open %s', method => {
    expect(check(method, '/api/public/banners', { remoteAddress: '203.0.113.10' }).status)
      .toHaveBeenCalledWith(403);
    expect(check(method, '/api/public/submit-offer-prompt', { remoteAddress: '203.0.113.10' }).status)
      .toHaveBeenCalledWith(403);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'GET', 'HEAD', 'OPTIONS'])(
    'allows private %s from loopback without a token (Stage-1 local control plane)',
    (method) => {
      expect(check(method, '/api/offers').next).toHaveBeenCalled();
      expect(check(method, '/api/offers', { remoteAddress: '::1' }).next).toHaveBeenCalled();
      expect(check(method, '/api/banners', { remoteAddress: '::ffff:127.0.0.1' }).next).toHaveBeenCalled();
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'requires a token for mutating %s on admin engagement paths when non-local',
    (method) => {
      expect(check(method, '/api/banners', {
        remoteAddress: '203.0.113.10',
        supplied: token,
      }).next).toHaveBeenCalled();
      expect(check(method, '/api/banners', { remoteAddress: '203.0.113.10' }).status)
        .toHaveBeenCalledWith(403);
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'GET', 'HEAD', 'OPTIONS'])(
    'requires a token for private %s from non-local peers',
    (method) => {
      expect(check(method, '/api/offers', { remoteAddress: '203.0.113.10' }).status).toHaveBeenCalledWith(403);
      expect(check(method, '/api/offers', { remoteAddress: '203.0.113.10', supplied: 'wrong' }).status)
        .toHaveBeenCalledWith(403);
      expect(check(method, '/api/offers', { remoteAddress: '203.0.113.10', supplied: token }).next)
        .toHaveBeenCalled();
    },
  );

  it('protects review evidence and does not accept a public path prefix when non-local', () => {
    expect(check('GET', '/API/OFFERS/1/REVIEW', { remoteAddress: '203.0.113.10' }).status)
      .toHaveBeenCalledWith(403);
    expect(check('GET', '/api/public/banners/private', { remoteAddress: '203.0.113.10' }).status)
      .toHaveBeenCalledWith(403);
  });

  it('fails closed for non-local callers without a sufficiently strong configured token', () => {
    delete process.env.ADMIN_ACCESS_TOKEN;
    expect(check('GET', '/api/offers', { remoteAddress: '203.0.113.10' }).status).toHaveBeenCalledWith(503);
    process.env.ADMIN_ACCESS_TOKEN = 'short';
    expect(check('POST', '/api/sync', { remoteAddress: '203.0.113.10' }).status).toHaveBeenCalledWith(503);
  });

  it('still allows loopback when ADMIN_ACCESS_TOKEN is unset', () => {
    delete process.env.ADMIN_ACCESS_TOKEN;
    expect(check('GET', '/api/offers').next).toHaveBeenCalled();
    expect(check('POST', '/api/offers/bulk-transition').next).toHaveBeenCalled();
  });
});
