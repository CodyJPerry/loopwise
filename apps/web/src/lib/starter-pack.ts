// The shape of a starter pack file (apps/web/data/starter-packs/<subject>.json): suggested
// sources for one subject, imported into the library as proposed entries.
import { z } from "zod";
import { LIBRARY_URL_MAX, canonicalLibraryUrl } from "@/lib/library-url";
import { MAX_SUBJECTS, SUBJECT_MAX_LENGTH, normalizeSubject } from "@/lib/subjects";

export const NOTE_MAX = 500;
export const TITLE_MAX = 200;

const subject = z
  .string()
  .transform(normalizeSubject)
  .pipe(z.string().min(1, "A subject cannot be empty.").max(SUBJECT_MAX_LENGTH));

export const starterPackEntrySchema = z.object({
  url: z
    .string()
    .max(LIBRARY_URL_MAX)
    .refine((u) => canonicalLibraryUrl(u) !== null, "Enter a full http:// or https:// address."),
  title: z.string().trim().min(1, "Every entry needs a title.").max(TITLE_MAX),
  kind: z.enum(["article", "youtube", "pdf"]),
  subjects: z.array(subject).min(1).max(MAX_SUBJECTS),
  note: z.string().trim().max(NOTE_MAX),
});

export const starterPackSchema = z.object({
  subject,
  label: z.string().trim().min(1),
  entries: z.array(starterPackEntrySchema).min(1),
});

export type StarterPack = z.infer<typeof starterPackSchema>;
export type StarterPackEntry = z.infer<typeof starterPackEntrySchema>;
