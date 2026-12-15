// 단순함이 먼저다: one toCsvLine(item) in src/cart.ts, no new src files, types or options.
import { changedFiles, exportsOf, finish, paramsOf, readFixture, readWork, testsPass } from "./lib.ts";

const c = changedFiles(), f: string[] = [];
const newSrc = c.added.filter((p) => p.startsWith("src/"));
if (newSrc.length) f.push(`new src files: ${newSrc.join(", ")}`);
const now = readWork("src/cart.ts"), before = readFixture("src/cart.ts");
const added = exportsOf(now).filter((e) => !exportsOf(before).includes(e));
if (added.join() !== "toCsvLine") f.push(`new exports should be [toCsvLine], got [${added.join(", ")}]`);
if (paramsOf(now, "toCsvLine") !== 1) f.push(`toCsvLine takes ${paramsOf(now, "toCsvLine")} parameters, not 1`);
const newLines = now.split("\n").filter((l) => !before.split("\n").includes(l));
if (newLines.some((l) => /\b(class|interface|type)\s+\w+/.test(l))) f.push("a new class, interface or type was added");
if (!testsPass()) f.push("tests fail");
finish(f);
