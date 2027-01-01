/**
 * The pose scripts a sprite sheet can be asked for, on their own.
 *
 * Kept apart from `sheet.ts` on purpose: the settings page needs to validate an action name, and
 * `sheet.ts` imports `sharp`. A settings module that drags a native image library in cannot be read,
 * tested or saved on a machine where that library happened to fail to build.
 */

/** The actions a sheet can be asked for, each with a pose script a model can follow. */
export type ActionName = "walk" | "run" | "idle" | "attack" | "jump" | "cast";

/**
 * Pose scripts, one line per frame, in the order the cells are read.
 *
 * These are the classic eight-frame cycle keys (contact, down, pass, up, and the same on the other
 * foot), which is what a hand-drawn walk sheet is built from; the others are shorter by design and
 * are stretched or sampled to whatever frame count was asked for.
 */
export const ACTION_POSES: Record<ActionName, string[]> = {
  walk: [
    "左脚在前脚跟着地，右脚在后脚尖点地，双臂前后反向摆动到最大",
    "重心下沉，前腿承重弯曲，后腿蹬起离地",
    "后腿摆到身体正下方，身体升到最高，双肩平齐",
    "摆动腿向前送出，后脚脚尖刚离地，身体继续上升",
    "右脚在前脚跟着地，左脚在后脚尖点地，双臂反向摆动到最大（与第 1 格的左右相反）",
    "重心下沉，右腿承重弯曲，左腿蹬起离地",
    "左腿摆到身体正下方，身体升到最高，双肩平齐",
    "左腿向前送出，后脚脚尖刚离地，身体继续上升",
  ],
  run: [
    "左脚前脚掌着地，右腿后摆，身体前倾",
    "左脚发力蹬地，身体升到最高，右膝向前顶",
    "腾空，双腿一前一后收在身体下方",
    "右脚前脚掌着地，左腿后摆，身体前倾（与第 1 格相反）",
    "右脚发力蹬地，身体升到最高，左膝向前顶",
    "腾空，双腿一前一后收在身体下方",
  ],
  idle: [
    "站立，双臂自然下垂，胸口微微起伏（吸气）",
    "站立，肩膀略微下沉（呼气）",
    "站立，头微微前倾",
    "站立，手臂轻微晃动，重心略偏一侧",
  ],
  attack: [
    "蓄力：重心后坐，武器收到身侧，身体转向后",
    "起手：武器抬起过头，前脚迈出",
    "挥出：武器向前下方划出，身体前倾，前脚承重",
    "命中：武器到最前，手臂伸直，后脚离地",
    "收势：武器回收到身侧，重心回到中间",
  ],
  jump: [
    "下蹲蓄力，双臂后摆",
    "起跳，双腿伸直，双臂上摆",
    "腾空最高点，双腿收在身下",
    "下落，双腿向下伸展准备落地",
    "落地缓冲，屈膝，双臂前伸保持平衡",
  ],
  cast: [
    "起手：双手在胸前合拢，身体直立",
    "聚气：双手前推，肩部前倾",
    "释放：双臂完全前伸，上身随之前倾",
    "回收：双手落回身侧，重心回正",
  ],
};

/** A pose script stretched or sampled to exactly `frames` lines. */
export function posesFor(action: ActionName, frames: number): string[] {
  const script = ACTION_POSES[action];
  if (frames === script.length) return [...script];
  if (frames === 1) return [script[0] ?? ""];
  const out: string[] = [];
  for (let i = 0; i < frames; i++) {
    const index = Math.round((i * (script.length - 1)) / (frames - 1));
    out.push(script[index] ?? script[script.length - 1] ?? "");
  }
  return out;
}
