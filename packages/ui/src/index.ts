// Tokens
export * from "../tokens";

// Brand
export { Mark, type MarkProps } from "./brand/mark";
export { DotMotif, type DotMotifProps, type DotMotifStep } from "./brand/dot-motif";
export { MARK, MARK_POSITIONS } from "./brand/geometry";

// Components (P1, design.md 2.3)
export { LoadingDots, type LoadingDotsProps } from "./components/loading-dots";
export { Button, type ButtonProps } from "./components/button";
export { buttonClassName, type ButtonSize, type ButtonVariant } from "./components/button-styles";
export { IconButton, type IconButtonProps } from "./components/icon-button";
export { FieldShell, useFieldIds, type FieldProps } from "./components/field";
export { Input, type InputProps } from "./components/input";
export { PhoneInput, type PhoneInputCountry, type PhoneInputProps } from "./components/phone-input";
export { OtpInput, type OtpInputProps } from "./components/otp-input";
export { Select, type SelectOption, type SelectProps } from "./components/select";
export {
  Chip,
  ChipGroup,
  type ChipGroupProps,
  type ChipOption,
  type ChipProps,
} from "./components/chip";
export {
  AudienceBadge,
  Badge,
  VerifiedBadge,
  type Audience,
  type BadgeProps,
  type BadgeTone,
} from "./components/badge";
export { MAX_DOTS, meterDots, SpotsMeter, type SpotsMeterProps } from "./components/spots-meter";
export {
  Avatar,
  AvatarStack,
  type AvatarPerson,
  type AvatarStackProps,
} from "./components/avatar-stack";
export {
  PlanCard,
  PlanCardSkeleton,
  type PlanCardProps,
  type PlanCardStatusPill,
  type PlanStatus,
} from "./components/plan-card";

// Visual direction v2 (design.md 2.7.5)
export {
  CategoryIcon,
  CategoryIconCircle,
  categoryIcon,
  categoryTintClass,
  categoryTintKey,
} from "./components/category";
export {
  CategoryFallbackCover,
  type CategoryFallbackCoverProps,
} from "./components/cover-fallback";
export { CoverImage, type CoverImageProps, type CoverSource } from "./components/cover-image";
export {
  DateTile,
  FactRow,
  StatTiles,
  type DateTileProps,
  type FactRowProps,
  type StatTile,
} from "./components/facts";
export { Facepile, type FacepileProps } from "./components/facepile";
export {
  ACTION_BAR_HEIGHT,
  ActionCard,
  StickyActionBar,
  type ActionCardProps,
  type StickyActionBarProps,
} from "./components/action-card";
export { LockedCard, type LockedCardProps } from "./components/locked-card";
export {
  CategoryRail,
  type CategoryRailOption,
  type CategoryRailProps,
} from "./components/category-rail";
export {
  CoverPicker,
  type CoverFocus,
  type CoverLibraryItem,
  type CoverPickerProps,
  type CoverPickerValue,
  type CoverUploadError,
  type CoverUploadStatus,
} from "./components/cover-picker";
export { ProgressDots, type ProgressDotsProps } from "./components/progress-dots";
export { Sheet, type SheetProps } from "./components/sheet";
export { LazySheet, type LazySheetProps } from "./components/lazy-sheet";
export { Dialog, type DialogProps } from "./components/dialog";
export { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/tabs";
export {
  BOTTOM_NAV_HEIGHT,
  BottomNav,
  type BottomNavItem,
  type BottomNavProps,
} from "./components/bottom-nav";
export { EmptyState, type EmptyStateProps } from "./components/empty-state";
export { ErrorState } from "./components/error-state";
export { Skeleton, SkeletonGroup, SkeletonText } from "./components/skeleton";
export { Toast, type ToastProps, type ToastTone } from "./components/toast";
export {
  ToastProvider,
  useToast,
  type ToastApi,
  type ToastInput,
} from "./components/toast-provider";
export { DateTimePicker, type DateTimePickerProps } from "./components/date-time-picker";
export { CostSplit, type CostSplitProps } from "./components/cost-split";
export { UiProvider } from "./components/ui-provider";

// Helpers
export { cn } from "./lib/cn";
export { fromWallTime, isWallDate, KARACHI, toWallTime } from "./lib/datetime";
export { isValidPkMobile, normalizeNationalNumber, PK_COUNTRY_CODE, toE164 } from "./lib/phone";
export { parseRupees, splitCost, type CostSplitResult } from "./lib/cost";
export { initialOf } from "./lib/initials";
export { isolateLtr } from "./lib/use-when";
