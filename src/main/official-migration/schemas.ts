import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  MIGRATION_MODULES,
  MIGRATION_FAILURES,
  MIGRATION_CREDENTIALS
} from '../../shared/official-migration'
const modeSchema = lazyZodSchema(() => z.enum(['merge', 'overwrite']).default('overwrite'))
const modulesSchema = lazyZodSchema(() =>
  z
    .array(z.enum(MIGRATION_MODULES))
    .min(1)
    .max(MIGRATION_MODULES.length)
    .refine((list) => new Set(list).size === list.length)
)
export const idSchema = lazyZodSchema(() => z.string().regex(/^\d{13}-[0-9a-f-]{36}$/))
export const intentSchema = lazyZodSchema(() => {
  const common = {
    mode: modeSchema,
    modules: modulesSchema,
    id: idSchema,
    applying: z.boolean().default(false)
  }
  return z
    .discriminatedUnion('action', [
      z.object({ ...common, action: z.literal('migrate'), backup: z.never().optional() }),
      z.object({ ...common, action: z.literal('restore'), backup: idSchema })
    ])
    .refine((intent) => intent.id !== intent.backup)
})
export const receiptSchema = lazyZodSchema(() => {
  const common = {
    action: z.enum(['migrate', 'restore']),
    mode: modeSchema,
    modules: modulesSchema,
    signInHints: z.array(z.enum(MIGRATION_CREDENTIALS)).default([])
  }
  return z.discriminatedUnion('success', [
    z.object({
      ...common,
      success: z.literal(true),
      problem: z.never().optional(),
      error: z.never().optional()
    }),
    z.object({
      ...common,
      success: z.literal(false),
      error: z.string().optional(),
      problem: z.object({ reason: z.enum(MIGRATION_FAILURES), detail: z.string().optional() })
    })
  ])
})
export type Intent = z.infer<typeof intentSchema>
export const manifestSchema = lazyZodSchema(() =>
  z.object({
    version: z.union([z.literal(1), z.literal(2)]),
    digest: z.string().optional(),
    addedProfiles: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/)).default([]),
    createdAt: z.number().int(),
    mode: modeSchema,
    modules: modulesSchema,
    files: z
      .array(
        z.object({
          name: z.string(),
          inventory: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .nullable()
        })
      )
      .min(1)
  })
)
export type Manifest = z.infer<typeof manifestSchema>
