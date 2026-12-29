import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    category: z.string().default('随笔'),
    tags: z.array(z.string()).default([]),
    cover: z.string().optional(),
    pinned: z.boolean().default(false),
    draft: z.boolean().default(false),
    encrypted: z.boolean().default(false),
    encryptedStorage: z.enum(['kv', 'inline']).optional(),
    password: z.string().optional(),
    passwordHint: z.string().optional(),
    encryptedPayload: z
      .object({
        salt: z.string(),
        iv: z.string(),
        ciphertext: z.string(),
        iterations: z.number().optional(),
      })
      .optional(),
    author: z.string().optional(),
  }),
});

const moments = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/moments' }),
  schema: z.object({
    pubDate: z.coerce.date(),
    location: z.string().optional(),
    mood: z.string().optional(),
    tags: z.array(z.string()).default([]),
    images: z.array(z.string()).default([]),
    pinned: z.boolean().default(false),
  }),
});

export const collections = { posts, moments };
