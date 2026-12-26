import { z } from "zod";
import { CITY_REGIONS, HIDDEN_CHARACTERS, cleanCityName, isCityRequestName } from "./cities";
import { uuidSchema } from "./ids";

/** "My city isn't listed": what the person typed and the nearest city on the list. */
export const cityRequestSchema = z
  .object({
    name: z
      .string()
      .max(200)
      .transform(cleanCityName)
      .refine(isCityRequestName, { error: "city_name_invalid" }),
    nearestCityId: uuidSchema,
  })
  .strict();
export type CityRequest = z.output<typeof cityRequestSchema>;

const cityName = (error: string) =>
  z
    .string({ error })
    .max(200, { error })
    .transform(cleanCityName)
    .pipe(
      z
        .string()
        .min(1, { error })
        .max(80, { error })
        .regex(/^[^<>\p{Cc}]+$/u, { error })
        .refine((name) => !HIDDEN_CHARACTERS.test(name), { error }),
    );

/** An admin adds a city, from a request or on their own. The database makes the slug from the English name. */
export const addCityInputSchema = z
  .object({
    nameEn: cityName("name_en").pipe(
      z.string().regex(/^[A-Za-z][A-Za-z .'()-]*$/, { error: "name_en" }),
    ),
    nameUr: cityName("name_ur").pipe(z.string().regex(/\p{Script=Arabic}/u, { error: "name_ur" })),
    region: z.enum(CITY_REGIONS, { error: "region" }),
    /** Other spellings, separated by commas (Latin or Urdu). */
    aliases: z
      .string()
      .max(400, { error: "aliases" })
      .regex(/^[^<>\p{Cc}]*$/u, { error: "aliases" })
      .refine((text) => !HIDDEN_CHARACTERS.test(text), { error: "aliases" })
      .transform((text) => [...new Set(text.split(/[,،]/).map(cleanCityName).filter(Boolean))])
      .pipe(z.array(z.string()).max(12, { error: "aliases" })),
    /** The requests this city answers (`name_key` of admin_list_city_requests). */
    requestKey: z.string().min(1).max(120).nullable(),
  })
  .strict();
export type AddCityInput = z.output<typeof addCityInputSchema>;

export const dismissCityRequestsInputSchema = z
  .object({ requestKey: z.string().min(1).max(120) })
  .strict();

/** Mark a city as a focus city, or take the mark away. */
export const cityFocusInputSchema = z.object({ id: uuidSchema, isFocus: z.boolean() }).strict();
