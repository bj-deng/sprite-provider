/**
 * Facing directions, as the four a top-down game needs.
 *
 * A walk cycle is not one sheet: a game walks down the screen, up it, and to both sides, and a character
 * drawn side-on cannot be reused for the down view. So a set is four sheets, and the right view is the
 * left view mirrored — the same drawing, flipped, which is what hand-drawn 2D games have always done
 * (odd-handed weapons and text are the reasons people redraw it, and those are rare in a walk cycle).
 *
 * Kept apart from `sheet.ts` so the settings page and the prompt builder can name a direction without
 * pulling in `sharp`.
 */

/** The four facings a top-down game needs, named as the screen directions the character moves toward. */
export type DirectionName = "down" | "up" | "left" | "right";

export interface DirectionSpec {
  name: DirectionName;
  /** What the settings page and the result list call it. */
  label: string;
  /** Said to the model, in words that describe the camera rather than the character's opinion of it. */
  facing: string;
}

export const DIRECTIONS: Record<DirectionName, DirectionSpec> = {
  down: {
    name: "down",
    label: "朝下（面向镜头）",
    facing: "从正前方平视角色：角色面朝画面下方（朝向镜头），能看到正脸、胸口与两只脚的前侧",
  },
  up: {
    name: "up",
    label: "朝上（背对镜头）",
    facing: "从正后方平视角色：角色面朝画面上方（背对镜头），只能看到后脑、后背与脚后跟",
  },
  left: {
    name: "left",
    label: "朝左（正侧面）",
    facing: "从角色正左侧平视：角色面朝画面左方，正侧面剪影，手臂与腿一前一后，鼻尖朝左",
  },
  right: {
    name: "right",
    label: "朝右（正侧面）",
    facing: "从角色正右侧平视：角色面朝画面右方，正侧面剪影，手臂与腿一前一后，鼻尖朝右",
  },
};

/** The four directions in the order a game's sprite list reads them. */
export const ALL_DIRECTIONS: DirectionName[] = ["down", "left", "right", "up"];

/** A set a caller can name instead of listing directions: `"4"` is the standard four-way set. */
export const DIRECTION_SETS: Record<string, DirectionName[]> = {
  "4": ALL_DIRECTIONS,
};

export function isDirection(value: string): value is DirectionName {
  return value === "down" || value === "up" || value === "left" || value === "right";
}

/**
 * The directions a request asked for, or `[]` for a single free-form sheet.
 *
 * Accepts a set name (`"4"`) or a list, drops duplicates, and keeps the canonical order so two calls
 * that name the same directions write the same atlas. An unknown name is refused instead of ignored:
 * silently dropping `"south"` would produce a set that looks complete and is missing a view.
 */
export function parseDirections(input: string[] | string | undefined): DirectionName[] {
  if (input === undefined) return [];
  const names = typeof input === "string" ? [input] : input;
  if (names.length === 0) return [];
  const wanted = new Set<DirectionName>();
  for (const raw of names) {
    const name = String(raw).trim().toLowerCase();
    const set = DIRECTION_SETS[name];
    if (set !== undefined) {
      for (const one of set) wanted.add(one);
      continue;
    }
    if (!isDirection(name)) {
      throw new Error(
        `directions: ${JSON.stringify(raw)} is not a facing (use down, up, left, right, or "4" for all four)`,
      );
    }
    wanted.add(name);
  }
  return ALL_DIRECTIONS.filter((one) => wanted.has(one));
}

/**
 * The directions that need their own drawing call, and the ones derived from a mirror.
 *
 * `right` is mirrored from `left` unless the caller says otherwise, because it is the same silhouette:
 * paying a second call for it buys a character that is subtly asymmetric, not a better sprite.
 */
export function planDirectionWork(
  directions: DirectionName[],
  opts: { mirrorRight?: boolean } = {},
): { draw: DirectionName[]; mirror: Array<{ from: DirectionName; to: DirectionName }> } {
  const mirrorRight = opts.mirrorRight !== false;
  if (directions.length === 0) return { draw: [], mirror: [] };
  const draw: DirectionName[] = [];
  const mirror: Array<{ from: DirectionName; to: DirectionName }> = [];
  const mirrorsRight = mirrorRight && directions.includes("left") && directions.includes("right");
  for (const one of directions) {
    if (mirrorsRight && one === "right") mirror.push({ from: "left", to: "right" });
    else draw.push(one);
  }
  return { draw, mirror };
}
