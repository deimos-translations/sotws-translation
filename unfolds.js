import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const separator = "<#>";

function sections(text) {
    const result = new Map();
    let section;
    for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
        if (!line) continue;
        if (line.startsWith("<!>ID<#>")) {
            const id = line.slice(8);
            if (!/^\d+$/.test(id) || result.has(id)) throw new Error(line);
            section = { headers: [line], notes: [], rows: new Map() };
            result.set(id, section);
        } else if (line.startsWith("<!>NAME<#>") || line.startsWith("<!>ORDER<#>")) {
            section.headers.push(line);
        } else if (line.startsWith("<!>")) {
            section.notes.push(line);
        } else {
            const index = line.indexOf(separator);
            const source = line.slice(0, index);
            if (index < 0 || section.rows.has(source)) throw new Error(line);
            section.rows.set(source, line.slice(index + separator.length));
        }
    }
    return result;
}

export function resolveTranslation(fresh, base, changes, sync, file) {
    const parent = sections(base);
    const local = sections(changes);
    const output = [];
    for (const [id, section] of sections(fresh)) {
        const shared = parent.get(id);
        const override = local.get(id);
        const lines = [...(override?.notes.length ? override.notes : sync ? [] : shared?.notes ?? [])];
        for (const source of section.rows.keys()) {
            const inherited = shared?.rows.get(source);
            const value = override?.rows.get(source);
            if (sync && value === undefined && inherited !== undefined) continue;
            if (sync && value !== undefined && value === inherited) {
                console.warn(`${file} #${id}: перевод совпадает с основным — ${source}`);
            }
            // An explicit empty translation keeps the original game text.
            lines.push(source + separator + (value ?? inherited ?? ""));
            override?.rows.delete(source);
        }
        if (lines.length) output.push(...section.headers, ...lines);
        local.delete(id);
        if (override?.rows.size) local.set(id, override);
    }
    if (local.size) {
        const obsolete = [...local].map(([id, section]) => `#${id} ${[...section.rows.keys()].join("\n")}`);
        throw new Error(`${file}: устаревшие строки Infinity Unfolds\n${obsolete.join("\n")}`);
    }
    return output.length ? output.join("\n") + "\n" : "";
}

export async function resolveUnfolds(fresh, sync) {
    const changes = "infinity-unfolds/translation";
    const files = new Set([...(await readdir(fresh)), ...(await readdir(changes))]);
    const pending = new Map();
    for (const file of files) {
        if (!file.endsWith(".txt")) continue;
        const [game, base, local] = await Promise.all([fresh, "translation", changes].map(async dir => {
            try {
                return await readFile(join(dir, file), "utf8");
            } catch (error) {
                if (error.code === "ENOENT") return "";
                throw error;
            }
        }));
        const text = resolveTranslation(game, base, local, sync, file);
        if (text !== (sync ? local : game)) pending.set(join(sync ? changes : fresh, file), text);
    }
    for (const [path, text] of pending) await writeFile(path, text);
}
