import { BadRequestException, ForbiddenException } from '@nestjs/common';

export const OPTICAL_MODES = ['DIRECT', 'EXTERNAL', 'INTERNAL', 'BOTH'] as const;
export function opticalConfig(activity: string | undefined, mode = 'DIRECT') {
  if (activity?.trim().toUpperCase() !== 'OPTICAL') {
    throw new ForbiddenException('الخدمة متاحة لشركات البصريات فقط');
  }
  if (!OPTICAL_MODES.some(m => m === mode)) throw new BadRequestException('وضع البصريات غير صالح');
  return {
    mode,
    internal: mode === 'INTERNAL' || mode === 'BOTH',
    external: mode === 'EXTERNAL' || mode === 'BOTH',
  };
}
