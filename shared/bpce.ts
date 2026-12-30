import { z } from 'zod';

export type Notices = { prompt: string; text: string }[];
export type Preview = { requestId: string; notices: Notices; digest: string };
export const bpceChoices = z
  .object({
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    title: z.enum(['Mme', 'M.']),
    processing: z.literal(true),
    future: z.boolean(),
  })
  .strict();
export type Choices = z.infer<typeof bpceChoices>;
