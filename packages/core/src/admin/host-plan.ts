import { canHostAudience, PLAN_AUDIENCES, type PlanAudienceChoice } from "../plans";
import { validatePlan, type PlanRuleContext, type PlanValidation } from "../plans-validation";
import type { Gender } from "../schemas/profile-basics";

/**
 * Plan rules when an ambassador creates a plan for someone else (docs/DECISIONS.md, W2.6).
 *
 * The audience rules belong to the HOST's gender. A host who hides from men has no gender in what a man
 * sees (`ambassador_find_hosts` leaves it out), so the browser and the server cannot judge a women-only
 * or men-only plan for them: only a family plan can be checked here, and `create_plan_for_host` still
 * applies the real rule. A woman ambassador sees the gender and has every audience the host does.
 */

/** Whether this audience can be checked as allowed for a host whose gender may be unknown (null). */
export function canHostAudienceFor(
  audience: PlanAudienceChoice,
  hostGender: Gender | null,
): boolean {
  return hostGender === null ? audience === "family" : canHostAudience(audience, hostGender);
}

/** Same as `validatePlan` in publish mode, with the host's gender known or hidden (null). */
export function validatePlanForHost(input: unknown, ctx: PlanRuleContext): PlanValidation {
  if (ctx.hostGender !== null) return validatePlan(input, ctx, "publish");
  // Unknown gender: judge every other rule as usual (a stand-in gender lets the audience rules pass),
  // then allow only the family audience.
  const result = validatePlan(input, { ...ctx, hostGender: "female" }, "publish");
  const audience = (input as { audience?: unknown } | null)?.audience;
  const known = (PLAN_AUDIENCES as readonly unknown[]).includes(audience);
  if (result.ok) {
    return result.data.audience === "family"
      ? result
      : { ok: false, errors: { audience: "audience_not_allowed" } };
  }
  if (known && audience !== "family" && result.errors.audience === undefined) {
    return { ok: false, errors: { ...result.errors, audience: "audience_not_allowed" } };
  }
  return result;
}
