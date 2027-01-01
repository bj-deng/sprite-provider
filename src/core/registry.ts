import type { ImageProvider } from "./provider.js";

/**
 * The provider registry: a plain Map and nothing else.
 *
 * No third-party framework, no async init, no capability probing yet — a host registers
 * the providers it is configured for, then resolves them by name.
 */
const providers = new Map<string, ImageProvider>();

/** Register (or replace) a provider under its own `name`. */
export function register(provider: ImageProvider): void {
  const name = provider.name.trim();
  if (!name) throw new Error("register: provider.name must be a non-empty string");
  providers.set(name, provider);
}

/** The provider called `name`. Throws a readable error listing what is registered. */
export function resolve(name: string): ImageProvider {
  const found = providers.get(name);
  if (found) return found;
  const known = list();
  throw new Error(
    known.length === 0
      ? `Unknown provider "${name}": no provider is registered yet (call bootstrap() first).`
      : `Unknown provider "${name}". Registered: ${known.join(", ")}.`,
  );
}

/** The registered provider, or undefined. For hosts that show a picker. */
export function tryResolve(name: string): ImageProvider | undefined {
  return providers.get(name);
}

/** Registered provider names, sorted. */
export function list(): string[] {
  return [...providers.keys()].sort();
}

/** Whether `name` is registered. */
export function has(name: string): boolean {
  return providers.has(name);
}

/** Unregister everything. Tests only; hosts register once at startup. */
export function clear(): void {
  providers.clear();
}
