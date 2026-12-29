import type { PreflightRule } from "../types.js";
import { bleedRule } from "./bleed.js";
import { barHeightRule, checkDigitRule, contrastRule, moduleSizeRule, quietZoneRule, xDimensionRule } from "./gs1.js";
import { fieldOfVisionRule, netQuantityHeightRule, particularsRule } from "./food.js";
import { inkLimitRule } from "./inkLimit.js";
import { missingContentRule, overflowRule } from "./layout.js";
import { lineWidthRule, registrationRule, specialInksRule, totalInkRule } from "./print.js";
import { safeZoneRule } from "./safeZone.js";
import { xHeightRule } from "./xHeight.js";

export { bleedRule, BLEED_SLIVER_MM } from "./bleed.js";
export { barHeightRule, checkDigitRule, contrastRule, moduleSizeRule, quietZoneRule, xDimensionRule } from "./gs1.js";
export type { ModuleSizeOptions } from "./gs1.js";
export {
  EU_PARTICULARS,
  EU_SMALL_PACK_PARTICULARS,
  fieldOfVisionRule,
  minFigureHeightMm,
  netQuantityHeightRule,
  parseQuantity,
  particularsRule,
  SAME_FIELD_ROLES,
} from "./food.js";
export type { ParticularsOptions } from "./food.js";
export { inkLimitRule } from "./inkLimit.js";
export { missingContentRule, overflowRule } from "./layout.js";
export { DEFAULT_MAX_TOTAL_INK, lineWidthRule, REGISTRATION_LINE_MM, REGISTRATION_TEXT_PT, registrationRule, specialInksRule, totalInkRule } from "./print.js";
export type { LineWidthOptions } from "./print.js";
export { backgroundInkAt } from "./background.js";
export { safeZoneRule } from "./safeZone.js";
export { minXHeightMm, xHeightRule } from "./xHeight.js";

/** The built-in rule set. Spread it to add your own: `[...defaultRules, myRule]`. */
export const defaultRules: readonly PreflightRule[] = [
  xHeightRule,
  fieldOfVisionRule,
  netQuantityHeightRule,
  xDimensionRule,
  moduleSizeRule(),
  quietZoneRule,
  checkDigitRule,
  contrastRule,
  barHeightRule,
  safeZoneRule,
  bleedRule,
  inkLimitRule,
  overflowRule,
  missingContentRule,
  totalInkRule,
  registrationRule,
  lineWidthRule(),
  specialInksRule,
];

/** `defaultRules` plus the EU food particulars check with its default roles. */
export const euFoodRules: readonly PreflightRule[] = [...defaultRules, particularsRule()];
