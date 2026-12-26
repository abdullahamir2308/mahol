import { listPublicPlansSoon, type MaholClient, type PublicPlanFull } from "@mahol/db";
import { logger } from "./log";

/** Cards in "Happening soon". */
export const LANDING_PLANS = 6;

/**
 * The next public family plans of all open cities, soonest first. One database call, however many cities there
 * are (lib/landing-plans.integration.test.ts counts them). Empty on any failure: the page works without.
 */
export async function loadLandingPlans(client: MaholClient): Promise<PublicPlanFull[]> {
  try {
    return await listPublicPlansSoon(client, LANDING_PLANS);
  } catch (error) {
    logger.error("landing: loading plans failed", { error });
    return [];
  }
}
