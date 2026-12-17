import type { WorkoutKind } from "./plan-api";

export type EmblemKind =
  | "easy" | "recovery" | "long" | "tempo" | "interval" | "hill" | "race"
  | "strength" | "rest" | "lt"
  | "run";

export const EMBLEM_KINDS: readonly EmblemKind[] = ["easy", "recovery", "long", "tempo", "interval", "hill", "race", "strength", "rest", "lt", "run"];

export interface EmblemSource {
  /** Kind of the Planned Workout. Strength and Rest decide the emblem; Run (or absent) defers to the Run Type. */
  workoutKind?: WorkoutKind | null;
  /** Run Type name, free text: the defaults are English (Easy, Long Run), runners and the AI add their own. */
  runType?: string | null;
  /** The activity or Planned Workout is a Field-test Threshold test. */
  ltTest?: boolean;
  /** Planned Workout title, written by the runner or the AI. Read only when the Run Type names no known kind. */
  title?: string | null;
}

const RACE_PATTERN = /race|แข่ง/;

/** Whether a Run Type name marks a Race (free text, case-insensitive, English or Thai). The one rule behind the race emblem and the Year Wrap races card. */
export function isRaceRunType(name: string): boolean {
  return RACE_PATTERN.test(name.trim().toLowerCase());
}

// Order matters: the first rule that matches wins, so "Long Easy Run" is long and "LT test" is not easy.
const RUN_TYPE_RULES: readonly [RegExp, EmblemKind][] = [
  [/\blt\b|lthr|threshold|เทสต์\s*lt/, "lt"],
  [/hill|เนิน|ขึ้นเขา/, "hill"],
  [/interval|fartlek|repeat|อินเทอร์วัล|อินเตอร์วัล/, "interval"],
  [/tempo|เทมโป/, "tempo"],
  [/long|ยาว/, "long"],
  [/recover|ฟื้น/, "recovery"],
  [/easy|เบา|สบาย/, "easy"],
  [RACE_PATTERN, "race"],
];

const ruleFor = (text: string | null | undefined): EmblemKind | undefined => {
  const name = text?.trim().toLowerCase();
  return name ? RUN_TYPE_RULES.find(([pattern]) => pattern.test(name))?.[1] : undefined;
};

/** The emblem for a Planned Workout kind and Run Type, then its title. Nothing recognisable gets the neutral run emblem. */
export function emblemKind({ workoutKind, runType, ltTest, title }: EmblemSource): EmblemKind {
  if (workoutKind === "Strength") return "strength";
  if (workoutKind === "Rest") return "rest";
  if (ltTest) return "lt";
  return ruleFor(runType) ?? ruleFor(title) ?? "run";
}

export const SHOE_TINTS = 8;

/** Which of the SHOE_TINTS tinted cut-outs a shoe wears; stable for a shoe id, so a pair keeps its colour. */
export function shoeTint(shoeId: string): number {
  let hash = 0;
  for (let i = 0; i < shoeId.length; i++) hash = (Math.imul(hash, 31) + shoeId.charCodeAt(i)) >>> 0;
  return hash % SHOE_TINTS;
}
