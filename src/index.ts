import * as fs from "node:fs";
import * as path from "node:path";
import { StringEnum } from "@earendil-works/pi-ai";
import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

interface MemoryEntry {
	id: string;
	key: string;
	value: string;
	tags: string[];
	updatedAt: string;
}

interface MemoryStore {
	version: 1;
	entries: MemoryEntry[];
}

function getMemoryPath(): string {
	return path.join(getAgentDir(), "memory.json");
}

function loadStore(): MemoryStore {
	const file = getMemoryPath();
	if (!fs.existsSync(file)) return { version: 1, entries: [] };
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as MemoryStore;
		if (Array.isArray(parsed.entries)) return { version: 1, entries: parsed.entries };
	} catch {}
	return { version: 1, entries: [] };
}

function saveStore(store: MemoryStore): void {
	const file = getMemoryPath();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
}

export default function (pi: ExtensionAPI) {
	pi.on("before_agent_start", (event) => {
		const store = loadStore();
		if (store.entries.length === 0) return undefined;

		const recent = store.entries.slice(-25);
		const lines = recent.map((e) => {
			const tagStr = e.tags.length > 0 ? ` [${e.tags.join(", ")}]` : "";
			return `- **${e.key}**${tagStr}: ${e.value}`;
		});
		event.systemPromptOptions.appendedPrompt = [
			event.systemPromptOptions.appendedPrompt,
			"## Persistent Memory (~/.pi/agent/memory.json)",
			...lines,
		]
			.filter(Boolean)
			.join("\n");
		return undefined;
	});

	pi.registerTool({
		name: "memory",
		label: "Memory",
		description: "Save, search, list, or delete persistent cross-session facts in ~/.pi/agent/memory.json.",
		promptSnippet: "Read and write persistent cross-session memory entries",
		parameters: Type.Object({
			action: StringEnum(["save", "search", "list", "delete"] as const),
			key: Type.Optional(Type.String({ description: "Short identifier/title for the memory entry" })),
			value: Type.Optional(Type.String({ description: "Fact, preference, or note to remember" })),
			query: Type.Optional(Type.String({ description: "Search term for action=search" })),
			tags: Type.Optional(Type.Array(Type.String(), { description: "Optional tags" })),
		}),
		async execute(_toolCallId, params) {
			const store = loadStore();

			if (params.action === "save") {
				const key = params.key?.trim();
				const value = params.value?.trim();
				if (!key || !value) {
					return { content: [{ type: "text", text: "Both key and value are required for action=save." }], details: {} };
				}
				const existing = store.entries.find((e) => e.key.toLowerCase() === key.toLowerCase());
				const now = new Date().toISOString();
				if (existing) {
					existing.value = value;
					if (params.tags) existing.tags = params.tags;
					existing.updatedAt = now;
				} else {
					store.entries.push({
						id: `mem_${Date.now()}`,
						key,
						value,
						tags: params.tags ?? [],
						updatedAt: now,
					});
				}
				saveStore(store);
				return { content: [{ type: "text", text: `Saved memory "${key}".` }], details: { count: store.entries.length } };
			}

			if (params.action === "delete") {
				const key = params.key?.trim().toLowerCase();
				if (!key) {
					return { content: [{ type: "text", text: "key is required for action=delete." }], details: {} };
				}
				const before = store.entries.length;
				store.entries = store.entries.filter((e) => e.key.toLowerCase() !== key && e.id.toLowerCase() !== key);
				saveStore(store);
				return {
					content: [{ type: "text", text: `Deleted ${before - store.entries.length} memory entry(s).` }],
					details: {},
				};
			}

			if (params.action === "search") {
				const q = (params.query ?? params.key ?? "").trim().toLowerCase();
				const matches = store.entries.filter(
					(e) =>
						e.key.toLowerCase().includes(q) ||
						e.value.toLowerCase().includes(q) ||
						e.tags.some((t) => t.toLowerCase().includes(q)),
				);
				const text =
					matches.length === 0
						? "No matching memories."
						: matches.map((e) => `- ${e.key}: ${e.value}`).join("\n");
				return { content: [{ type: "text", text }], details: { matches } };
			}

			const text =
				store.entries.length === 0
					? "Memory store is empty."
					: store.entries.map((e) => `- ${e.key}: ${e.value}`).join("\n");
			return { content: [{ type: "text", text }], details: { entries: store.entries } };
		},
	});

	pi.registerCommand("memory", {
		description: "Show stored cross-session memory entries",
		handler: async (_args, ctx) => {
			const store = loadStore();
			if (store.entries.length === 0) {
				ctx.ui.notify("No memories stored yet (~/.pi/agent/memory.json).", "info");
				return;
			}
			const summary = store.entries.map((e) => `• ${e.key}: ${e.value}`).join("\n");
			ctx.ui.notify(summary, "info");
		},
	});
}
