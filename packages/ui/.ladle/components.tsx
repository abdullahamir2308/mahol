import type { GlobalProvider } from "@ladle/react";
import "../src/stories/ladle.css";

/**
 * Global provider for every story. Each story wraps itself in <Frame> (providers + locale + dir), so
 * nothing else is needed here: the Ladle RTL toggle only flips the page chrome; use the "Rtl" stories
 * for the real Urdu/RTL rendering.
 */
export const Provider: GlobalProvider = ({ children }) => <>{children}</>;
