import { z } from 'zod';
import {
  SITE_EFFECT_INTENSITIES,
  SITE_EFFECT_SCOPES,
  SITE_EFFECT_TYPES,
} from '@/domain/site-effects';

const optionalLabel = z
  .union([z.string().trim().max(200), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

export const UpdateSiteEffectsSchema = z.object({
  enabled: z.boolean().optional(),
  effectType: z.enum(SITE_EFFECT_TYPES).optional(),
  intensity: z.enum(SITE_EFFECT_INTENSITIES).optional(),
  scope: z.enum(SITE_EFFECT_SCOPES).optional(),
  label: optionalLabel,
  activeFrom: z.string().datetime().nullable().optional(),
  activeTo: z.string().datetime().nullable().optional(),
});

export type UpdateSiteEffectsInput = z.infer<typeof UpdateSiteEffectsSchema>;
