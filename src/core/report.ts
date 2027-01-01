/**
 * The run's own report: what was measured, in one page a person can read without opening 8+ PNGs.
 *
 * Every line here comes from a number the pipeline measured (frame boxes, ground line, overlap, loop
 * closure). Nothing is a claim about the prompt, and nothing is a guess about quality that the pixels
 * do not support — a broken cycle is written as broken, with the pair that broke it named.
 *
 * Markdown on purpose: it opens in the harness, in Feishu, in a browser and in an editor, and it diffs
 * when the same character is drawn twice.
 */
import type { Consistency, Grid, InkMetrics, LoopFacts } from "./sheet.js";

export interface ReportFrame {
  index: number;
  metrics: InkMetrics;
}

export interface ReportDirection {
  /** `down` / `up` / `left` / `right`, or `single` for a free-form sheet. */
  direction: string;
  /** What to call it in Chinese, e.g. 朝下（面向镜头）. */
  label: string;
  /** Derived by flipping another direction instead of costing a call. */
  mirrored: boolean;
  /** The raw model answer this direction came from, when it was drawn. */
  source: string | null;
  grid: Grid;
  frames: ReportFrame[];
  spreads: { baseline: number; height: number; width: number };
  consistency: Consistency;
  loop: LoopFacts;
  warnings: string[];
}

export interface ReportInput {
  name: string;
  provider: string;
  model: string;
  action: string | null;
  frameSize: number;
  alphaFloor: number;
  align: string;
  normalize: string;
  directions: ReportDirection[];
  /** How many billed generation calls the run made. */
  calls: number;
  files: string[];
  warnings: string[];
}

const percent = (value: number): string => `${(value * 100).toFixed(value < 0.01 ? 2 : 1)}%`;

/** A `4x2` grid as one cell of a table. */
const gridText = (grid: Grid): string => `${grid.cols}×${grid.rows}（${grid.frames} 帧）`;

function frameTable(direction: ReportDirection): string[] {
  const lines = [
    "| 帧 | 底边 y | 脚位 x | 高 | 宽 | 覆盖 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const frame of direction.frames) {
    const m = frame.metrics;
    lines.push(
      `| ${frame.index} | ${m.bottom < 0 ? "—" : String(m.bottom)} | ${m.foot < 0 ? "—" : m.foot.toFixed(1)} | ` +
        `${m.height === 0 ? "—" : String(m.height)} | ${m.width === 0 ? "—" : String(m.width)} | ${percent(m.coverage)} |`,
    );
  }
  return lines;
}

/** The whole report. Pure: the same input always writes the same text. */
export function buildSheetReport(input: ReportInput): string {
  const lines: string[] = [];
  lines.push(`# 精灵图集报告 — ${input.name}`, "");
  lines.push(
    `- 模型：\`${input.provider}\` / \`${input.model}\``,
    `- 动作脚本：${input.action === null ? "无（自由发挥）" : `\`${input.action}\``}`,
    `- 每帧画布：${input.frameSize}px，对齐 \`${input.align}\`，缩放归一 \`${input.normalize}\`，透明阈值 ${input.alphaFloor}`,
    `- 方向：${input.directions.length === 0 ? "单个" : input.directions.map((one) => one.direction).join(" / ")}`,
    `- 计费调用：${input.calls} 次（镜像得到的方向不额外调用）`,
    "",
  );

  for (const direction of input.directions) {
    const title = direction.direction === "single"
      ? "## 图集"
      : `## 方向 ${direction.direction} — ${direction.label}`;
    lines.push(title, "");
    const how = direction.mirrored
      ? `由另一方向水平镜像得到，没有额外调用${direction.source === null ? "" : `（源文件 \`${direction.source}\`）`}`
      : direction.source === null
        ? "由模型直接绘制"
        : `由模型直接绘制（原始答案 \`${direction.source}\`）`;
    lines.push(`- 网格：${gridText(direction.grid)}；${how}`);
    lines.push(
      `- 抖动（合成前，sheet 像素）：基线 ${direction.spreads.baseline}px / 身高 ${direction.spreads.height}px / 宽度 ${direction.spreads.width}px`,
    );
    lines.push(
      `- 帧间重叠：最差 ${percent(direction.consistency.min)}` +
        (direction.consistency.worst === null ? "" : `（第 ${direction.consistency.worst.join("、")} 帧）`) +
        `，平均 ${percent(direction.consistency.mean)}；上半身最差 ${percent(direction.consistency.bodyMin)}`,
    );
    lines.push(
      `- 循环：首尾闭合 ${percent(direction.loop.closure)}，相邻步进 ${direction.loop.minStep.toFixed(2)}–${direction.loop.maxStep.toFixed(2)}` +
        (direction.loop.repeats.length === 0
          ? "，没有几乎重复的相邻帧"
          : `，几乎重复的相邻帧：${direction.loop.repeats.map((pair) => pair.join("-")).join("、")}`),
    );
    lines.push("", ...frameTable(direction), "");
    if (direction.warnings.length > 0) {
      lines.push("这一方向的问题：", "");
      for (const warning of direction.warnings) lines.push(`- ${warning}`);
      lines.push("");
    }
  }

  if (input.warnings.length > 0) {
    lines.push("## 整批的问题", "");
    for (const warning of input.warnings) lines.push(`- ${warning}`);
    lines.push("");
  }

  lines.push("## 文件", "");
  for (const file of input.files) lines.push(`- \`${file}\``);
  lines.push("");
  lines.push(
    "## 怎么用",
    "",
    "- 图集 PNG + `-atlas.json`：一行动作即一张纹理，按 JSON 里的 `x/width` 切帧；四方向时每行一个方向。",
    "- `-phaser.json`：TexturePacker（JSON Hash）格式，Phaser / PixiJS / TexturePacker 直接读；`frameTags` 每段是一个方向的动作。",
    "- `-anim-*.gif`：只是给人看的循环预览，别直接塞进游戏（GIF 只有 1 位透明）。",
    "- `frames/` 下的单帧：需要逐帧修某一张时改这里，再按同名 atlas.json 重新打包。",
    "",
  );
  return `${lines.join("\n")}\n`;
}
