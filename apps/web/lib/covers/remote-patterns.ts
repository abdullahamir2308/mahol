/**
 * Uploaded plan covers live in the public `plan-covers` bucket of the Supabase project named by
 * NEXT_PUBLIC_SUPABASE_URL. They are pre-sized (800w/1600w) and served via srcSet; the pattern lets
 * next/image accept them wherever a component passes one through it.
 */
export function supabaseCoverPatterns(raw = process.env.NEXT_PUBLIC_SUPABASE_URL) {
  if (!raw) return [];
  try {
    const url = new URL(raw);
    return [
      {
        protocol: url.protocol.replace(":", "") as "http" | "https",
        hostname: url.hostname,
        port: url.port,
        pathname: "/storage/v1/object/public/plan-covers/**",
      },
    ];
  } catch {
    return [];
  }
}
