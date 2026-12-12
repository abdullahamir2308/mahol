import { z } from "zod";

/** A UUID (v4 or any version), as used for every Mahol row id. */
export const uuidSchema = z.uuid();

export type Uuid = z.infer<typeof uuidSchema>;
