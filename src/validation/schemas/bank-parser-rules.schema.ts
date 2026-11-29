import { z } from 'zod';

export const parserRuleInputSchema = z.object({
  bank: z.string().trim().min(1),
  field: z.string().trim().min(1),
  rule_type: z.string().trim().min(1),
  pattern: z.string().nullable().optional(),
  flags: z.string().optional(),
  capture_group: z.number().int().optional(),
  notes: z.string().nullable().optional(),
  priority: z.number().int().optional(),
  source_path: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  source_type: z.string().nullable().optional(),
  status: z.string().optional(),
});

export const parserRuleUpdateSchema = parserRuleInputSchema.omit({ bank: true }).partial();
