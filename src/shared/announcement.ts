import * as v from 'valibot';

export const AnnouncementIdSchema = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128));

const AnnouncementSchema = v.object({
  id: AnnouncementIdSchema,
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  body: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(240)),
});

export type Announcement = v.InferOutput<typeof AnnouncementSchema>;

export const AnnouncementResponseSchema = v.object({ announcement: v.nullable(AnnouncementSchema) });
