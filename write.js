import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import psd from "psd.js";
import { resolveUnfolds } from "./unfolds.js";
import { patchGame } from "./patch.js";

async function unpack(archive, data) {
    const { default: init, decryptArchive } = await import("rpgmard-wasm");
    await init({ module_or_path: await readFile(new URL(import.meta.resolve("rpgmard-wasm/rpgmard_wasm_bg.wasm"))) });
    const decoder = new TextDecoder();
    await mkdir(data);
    for (const entry of decryptArchive(await readFile(archive))) {
        const match = /^Data[\\/]([a-z0-9_]+\.rvdata2)$/i.exec(decoder.decode(entry.path));
        if (match) {
            await writeFile(join(data, match[1]), entry.data, { flag: "wx" });
        }
    }
}

async function exportGraphics(output, root) {
    const source = join(root, "img/translation/Graphics");
    for (const folder of await readdir(source)) {
        const target = join(output, "Graphics", folder);
        await mkdir(target, { recursive: true });
        for (const file of await readdir(join(source, folder))) {
            const path = join(source, folder, file);
            if (file.endsWith(".psd")) {
                const document = await psd.open(path);
                await document.image.saveAsPng(join(target, file.replace(/\.psd$/, ".png")));
            } else if (file.endsWith(".png")) {
                await copyFile(path, join(target, file));
            }
        }
    }
}

const sync = process.argv[2] === "--sync-unfolds";
const unfolds = sync || process.argv[2] === "--unfolds";
const root = unfolds ? "infinity-unfolds" : ".";
const archive = process.argv[unfolds ? 3 : 2];
const input = await mkdtemp(join(tmpdir(), "rvpacker-"));
try {
    const data = join(input, "Data");
    if (archive) {
        await unpack(archive, data);
    } else {
        await cp(unfolds ? "data-unfolds" : "data", data, { recursive: true });
    }
    await patchGame(input, root);
    await copyFile(join(root, "Game.ini"), join(input, "Game.ini"));
    const translation = join(input, "translation");
    if (unfolds) {
        await mkdir(translation);
        await copyFile(join(root, "translation/.rvpacker-ignore"), join(translation, ".rvpacker-ignore"));
        execFileSync("rvpacker-txt-rs", ["read", "-i", input, "-o", input, "-d", "allow", "--ignore"], { stdio: "inherit" });
        await resolveUnfolds(translation, sync);
    } else {
        await cp("translation", translation, { recursive: true });
    }
    if (!sync) await pack(input);
} finally {
    await rm(input, { recursive: true, force: true });
}

async function pack(input) {
    execFileSync("rvpacker-txt-rs", ["write", "-i", input, "-o", input], { stdio: "inherit" });

    const output = join(input, "output");
    await exportGraphics(output, ".");
    if (unfolds) await exportGraphics(output, root);
    const changelog = (await readdir(root)).find(file => file.endsWith(".html"));
    if (!changelog) {
        throw new Error("Не найден список изменений.");
    }
    await copyFile(join(root, changelog), join(output, changelog));

    const zip = new ZipWriter(new Uint8ArrayWriter());
    for (const file of await readdir(output, { recursive: true, withFileTypes: true })) {
        if (file.isFile()) {
            const path = join(file.parentPath, file.name);
            const bytes = await readFile(path);
            await zip.add(relative(output, path).replaceAll("\\", "/"), new Uint8ArrayReader(bytes));
        }
    }
    const version = changelog.split(" ")[0];
    await mkdir("output", { recursive: true });
    await writeFile(join("output", `${unfolds ? "infinity-unfolds-" : ""}${version}.zip`), await zip.close());
    if (!unfolds) await cp(output, "output", { recursive: true });
}
