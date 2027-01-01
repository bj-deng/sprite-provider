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
import type { Consistency, FrameOutlier, Grid, InkMetrics, LoopFacts } from "./sheet.js";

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
  /** Frames that do not measure like the rest of this facing. */
  outliers: FrameOutlier[];
  /** Frames that were replaced by a donor frame, one line each. */
  fixes: string[];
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
  /** Set when the batch forced every facing onto one ink height. */
  harmonize: { targetHeight: number; source: string } | null;
  /** Set when the whole run was mapped onto one palette. */
  palette: { requested: number; colors: number; before: number; movedFraction: number; maxShift: number; frames: number } | null;
}

const percent = (value: number): string => `${(value * 100).toFixed(value < 0.01 ? 2 : 1)}%`;

/** A `4x2` grid as one cell of a table. */
const gridText = (grid: Grid): string => `${grid.cols}×${grid.rows}（${grid.frames} 帧）`;

const median = (values: number[]): number => {
  const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** One facing's numbers as one row, for the cross-facing table. */
function facingRow(direction: ReportDirection): string {
  const frames = direction.frames.map((frame) => frame.metrics);
  const height = median(frames.map((one) => one.height));
  const width = median(frames.map((one) => one.width));
  const coverage = median(frames.map((one) => Math.round(one.coverage * 1000)));
  const outliers = direction.outliers.length === 0 ? "—" : direction.outliers.map((one) => `第 ${one.index} 帧`).join("、");
  return `| ${direction.direction} | ${height === 0 ? "—" : String(height)} | ${width === 0 ? "—" : String(width)} | ` +
    `${(coverage / 10).toFixed(1)}% | ${percent(direction.loop.closure)} | ${outliers} |`;
}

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
    if (direction.outliers.length > 0) {
      lines.push(
        "- 离群帧：" +
          direction.outliers
            .map(
              (one) =>
                `第 ${one.index} 帧 ${one.width}×${one.height}（本方向中位 ${one.medianWidth}×${one.medianHeight}，${one.kind}）`,
            )
            .join("；"),
      );
    }
    for (const fix of direction.fixes) lines.push(`- 已修补：${fix}`);
    lines.push("", ...frameTable(direction), "");
    if (direction.warnings.length > 0) {
      lines.push("这一方向的问题：", "");
      for (const warning of direction.warnings) lines.push(`- ${warning}`);
      lines.push("");
    }
  }

  if (input.palette !== null) {
    const one = input.palette;
    lines.push("## 色板", "");
    lines.push(
      `- 整批 ${one.frames} 帧共用一套 ${one.colors} 色色板（要求 ${one.requested} 色以内）。`,
      `- 原图有 ${one.before} 种颜色；${percent(one.movedFraction)} 的不透明像素被改到最近邻色，单通道最大位移 ${one.maxShift}/255。`,
      "- 透明度不变：alpha 为 0 的像素一个没动，所以帧的轮廓与对齐不受影响。",
      "",
    );
  }

  if (input.directions.length > 1) {
    lines.push("## 跨方向一致性", "");
    if (input.harmonize !== null) {
      lines.push(
        `- 四个方向统一归一身高：**${input.harmonize.targetHeight}px**（取自 ${input.harmonize.source} 方向），` +
          `所以四行是同一个角色同一个大小；关掉 harmonize 时每个方向只会按自己的画布缩放。`,
      );
    } else {
      lines.push("- 没有统一身高（harmonize 关掉了或只有一个方向），每行按自己的画布缩放，行与行之间可能大小不一。");
    }
    lines.push("", "| 方向 | 帧高中位 | 帧宽中位 | 覆盖率中位 | 首尾闭合 | 离群帧 |", "| --- | --- | --- | --- | --- | --- |");
    for (const direction of input.directions) lines.push(facingRow(direction));
    lines.push("");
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
