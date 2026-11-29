import { z } from 'zod';

export const customRuleInputSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  group_name: z.string().optional(),
  severity: z.string().optional(),
  field_path: z.string().trim().min(1),
  operator: z.string().trim().min(1),
  config: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().nullable().optional(),
  banks: z.array(z.string()).nullable().optional(),
});

export const customRuleUpdateSchema = customRuleInputSchema.partial();
