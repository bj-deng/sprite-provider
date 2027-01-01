/**
 * A self-contained `defineTool`, with the same two jobs as `@deepseek-ai/dsh-tools`': it hands the registry a
 * JSON Schema for the arguments, and it validates those arguments before `execute` runs.
 *
 * **Why not import the host's package.** A plugin is mounted out of the *profile's* `node_modules`, and the
 * harness's own `@deepseek-ai/*` packages do not resolve from there — `dsh-tools@0.4.0-rc.2` imports
 * `@deepseek-ai/dsh-scope`, `dsh-llm`, `dsh-util-values` and `dsh-error`, whose install is peer-provided by the
 * app, so a plugin that imports it dies on load with `ERR_MODULE_NOT_FOUND`. Plugins in the wild import node
 * builtins only, for exactly this reason. So the contract is restated here — small, version-independent, and
 * the same shape the registry consumes — instead of borrowing a package only the host can see.
 */

/** The JSON Schema subset these tools use. Anything wider is a mistake here, not a gap to fill later. */
export interface JsonSchema {
  /** `parameters` is handed to the registry as an opaque JSON object, so the open index is part of the shape. */
  [key: string]: unknown;
  type?: "object" | "array" | "string" | "number" | "boolean";
  description?: string;
  enum?: string[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
}

/** What a tool call is allowed to read from the execution context. */
export interface ToolExec {
  signal?: AbortSignal;
}

/** A rendered result: the text a model reads back. */
export interface TextBlock {
  type: "text";
  text: string;
}

/**
 * The registry-ready shape: model-facing schema first, execution and rendering behind it.
 *
 * `render` and `execute` are deliberately loose here: the registry hands them a `JsonValue`, not the
 * caller's own type, so the generic belongs on `defineTool`'s options (where the call site gets inference)
 * and not on the object handed over.
 */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
  output: {
    schema: JsonSchema;
    render: (args: unknown, value: any) => TextBlock[];
  };
  execute: (args: any, exec: ToolExec) => Promise<any>;
}

/** Invalid model-generated arguments. Carries every violation, so one round trip fixes them all. */
export class ToolArgsError extends Error {
  readonly code = "INVALID_ARGS";
  readonly violations: string[];

  constructor(violations: string[]) {
    super(`invalid arguments: ${violations.join("; ")}`);
    this.name = "ToolArgsError";
    this.violations = violations;
  }
}

function actualType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/**
 * Violations of `value` against `schema`, path-qualified; empty means valid.
 *
 * Only the keywords this file's schemas use are enforced: `type`, `enum`, `required`, `properties`,
 * `items`, and `additionalProperties: false`. A keyword that is not here is not silently ignored — it is
 * absent from the declared schemas in the first place.
 */
export function validateArgs(schema: JsonSchema, value: unknown, path = "args"): string[] {
  const violations: string[] = [];
  if (schema.type !== undefined && actualType(value) !== schema.type) {
    violations.push(`${path}: expected ${schema.type}, got ${actualType(value)}`);
    return violations;
  }
  if (schema.enum !== undefined && !schema.enum.includes(value as string)) {
    violations.push(`${path}: expected one of ${schema.enum.join(" | ")}, got ${JSON.stringify(value)}`);
    return violations;
  }
  if (schema.type === "object" && value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (record[key] === undefined) violations.push(`${path}.${key}: required`);
    }
    const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
    for (const [key, member] of Object.entries(properties)) {
      if (record[key] !== undefined) violations.push(...validateArgs(member as JsonSchema, record[key], `${path}.${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (properties[key] === undefined) violations.push(`${path}.${key}: unexpected`);
      }
    }
  }
  if (schema.type === "array" && Array.isArray(value) && schema.items !== undefined) {
    const items = schema.items as JsonSchema;
    value.forEach((one, index) => violations.push(...validateArgs(items, one, `${path}[${index}]`)));
  }
  return violations;
}

/**
 * Define a tool: the declared schema goes to the registry as-is, and `execute` is wrapped so invalid
 * arguments never reach the provider.
 */
export function defineTool<Args, Value>(options: {
  name: string;
  description: string;
  parameters: JsonSchema;
  output: { schema: JsonSchema; render(args: Args, value: Value): TextBlock[] };
  execute(args: Args, exec: ToolExec): Promise<Value>;
}): ToolDefinition {
  const { name, description, parameters, output, execute } = options;
  const guarded = async (args: unknown, exec: ToolExec): Promise<unknown> => {
    const violations = validateArgs(parameters, args);
    if (violations.length > 0) throw new ToolArgsError(violations);
    return execute(args as Args, exec);
  };
  return {
    name,
    description,
    parameters,
    output: {
      schema: output.schema,
      render: (args, value) => output.render(args as Args, value as Value),
    },
    execute: guarded,
  };
}
