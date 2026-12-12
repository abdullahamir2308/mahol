import { clsx, type ClassValue } from "clsx";

/** Joins class names. Tailwind classes here use logical utilities only (ms-, me-, ps-, pe-, start-, end-). */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}
