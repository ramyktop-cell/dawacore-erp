jest.mock('@nestjs/common', () => ({
  Injectable: () => (target: any) => target,
  Logger: class {},
  BadRequestException: class extends Error {},
  ForbiddenException: class extends Error {},
}));
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
jest.mock('src/core/prisma/prisma.service', () => ({ PrismaService: class {} }));

import { opticalConfig } from './optical';
import { SettingsService } from '../modules/settings/services/settings.service';
import { normalizeBusinessType } from '../auth/auth.service';

describe('Optical activities', () => {
  it.each([
    ['DIRECT', false, false], ['INTERNAL', true, false],
    ['EXTERNAL', false, true], ['BOTH', true, true],
  ] as const)('returns only enabled workshops for %s', (mode, internal, external) => {
    expect(opticalConfig('OPTICAL', mode)).toEqual({ mode, internal, external });
  });

  it.each(['PHARMACY', 'CLOTHING', 'TRADING', 'SUPERMARKET'])('preserves %s', activity => {
    expect(normalizeBusinessType(activity)).toBe(activity);
    expect(() => opticalConfig(activity, 'BOTH')).toThrow();
  });

  it('defaults to direct and rejects unknown modes', () => {
    expect(normalizeBusinessType(' optical ')).toBe('OPTICAL');
    expect(opticalConfig('OPTICAL').mode).toBe('DIRECT');
    expect(() => opticalConfig('OPTICAL', 'unknown')).toThrow();
  });

  it('reads settings only for the current company including legacy activity keys', async () => {
    const db = { companySetting: { findMany: jest.fn(({where}) => Promise.resolve([
      { key: 'BUSINESS_TYPE', value: where.companyId === 'a' ? 'OPTICAL' : 'TRADING' },
      { key: 'opticalMode', value: 'BOTH' },
    ])) } };
    const service = new SettingsService(db as any);
    await expect(service.getOpticalConfig('a')).resolves.toMatchObject({ external: true, internal: true });
    await expect(service.getOpticalConfig('b')).rejects.toThrow();
  });

  it('rejects invalid batch and single writes before persistence', async () => {
    const db = { companySetting: { findMany: jest.fn().mockResolvedValue([{key:'businessType',value:'OPTICAL'}]), upsert: jest.fn(), update: jest.fn() },
      $transaction: (fn: any) => fn(db) };
    const service = new SettingsService(db as any);
    await expect(service.bulkUpdate('a', {settings: {opticalMode:'invalid'}})).rejects.toThrow('غير صالح');
    await expect(service.updateOne('a','opticalMode','invalid')).rejects.toThrow('غير صالح');
    expect(db.companySetting.upsert).not.toHaveBeenCalled();
    expect(db.companySetting.update).not.toHaveBeenCalled();
  });
});
