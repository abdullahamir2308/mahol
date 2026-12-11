"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { localeCookie, parseLocaleForm } from "./locale-form";

/**
 * Server action behind the language switcher: <form action={setLocale}> with a hidden `locale` field.
 * Works without client JavaScript (plain form POST) and re-renders the page in the new language and direction.
 */
export async function setLocale(formData: FormData): Promise<void> {
  const locale = parseLocaleForm(formData);
  if (!locale) return;
  (await cookies()).set(localeCookie(locale));
  revalidatePath("/", "layout");
}
