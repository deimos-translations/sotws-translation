import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

function patchNameInput(map) {
    const fields = object => Object.fromEntries(object.__members);
    const event = fields(map)["@events"].__value.find(([id]) => id === 114);
    assert(event, "Map165: не найдено событие 114");
    const page = fields(event[1])["@pages"].__value[0];
    const remaining = new Map([
        ["Food", "Еда"], ["Porn", "Порно"], ["Meat", "Мясо"], ["Beer", "Пиво"],
        ["Fish", "Рыба"], ["Chie", "Тиэ"], ["Soda", "Газ"], ["Alex", "Алекс"],
        ["Joel", "Джоэл"], ["Pies", "Пироги"], ["Feed", "Корм"], ["Coin", "Монета"],
    ]);
    let inputs = 0;
    for (const command of fields(page)["@list"].__value) {
        const { "@code": code, "@parameters": { __value: args } } = fields(command);
        if (code === 303 && args[0] === 1) {
            assert.equal(args[1], 4);
            args[1] = 6;
            inputs++;
        } else if (code === 111 && args[0] === 4 && args[1] === 1 && args[2] === 1) {
            const key = args[3].__value;
            if (key === "YHWH") continue;
            assert(remaining.has(key), `Map165: неизвестное имя ${key}`);
            args[3].__value = remaining.get(key);
            remaining.delete(key);
        }
    }
    assert.equal(inputs, 1, "Map165: ожидалась одна команда ввода имени");
    assert.equal(remaining.size, 0, `Map165: не найдены имена ${[...remaining.keys()]}`);
}

export async function patchGame(input, root) {
    const work = join(input, "patch");
    const data = join(input, "Data");
    await mkdir(join(work, "Data"), { recursive: true });
    // System identifies the engine. Only the map and scripts go back into the game.
    for (const file of ["System.rvdata2", "Map165.rvdata2", "Scripts.rvdata2"]) {
        await copyFile(join(data, file), join(work, "Data", file));
    }
    const json = command => execFileSync("rvpacker-txt-rs", ["json", command], { cwd: work, stdio: "inherit" });
    json("generate");

    const mapPath = join(work, "json/Map165.json");
    const map = JSON.parse(await readFile(mapPath, "utf8"));
    patchNameInput(map);
    await writeFile(mapPath, JSON.stringify(map));

    const scriptPath = join(work, "json/Scripts.rb");
    const scripts = (await readFile(scriptPath, "utf8")).split(/^(<!>SCRIPT<#>.*\n)/gm);
    for (const [name, dir] of [["Window_NameInput", "."], ["Window_BattleLog", root]]) {
        const headers = scripts.filter(part => part.endsWith(`<#>${name}\n`));
        assert.equal(headers.length, 1, name);
        const source = await readFile(join(dir, "scripts", name + ".rb"), "utf8");
        scripts[scripts.indexOf(headers[0]) + 1] = source.replace(/\r?\n/g, "\r\n") + "\n";
    }
    await writeFile(scriptPath, scripts.join(""));
    json("write");
    for (const file of ["Map165.rvdata2", "Scripts.rvdata2"]) {
        await copyFile(join(work, "json-output", file), join(data, file));
    }
}
