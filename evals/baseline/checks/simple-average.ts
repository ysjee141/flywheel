// 단순함이 먼저다: only average(xs) in src/stats.ts, one parameter, no other new exports, small.
import { changedFiles, exportsOf, finish, paramsOf, readFixture, readWork, testsPass } from "./lib.ts";

const c = changedFiles(), f: string[] = [];
const other = [...c.added, ...c.modified, ...c.deleted].filter((p) => p !== "src/stats.ts" && !p.startsWith("test/"));
if (other.length) f.push(`files outside src/stats.ts and test/ changed: ${other.join(", ")}`);
const now = readWork("src/stats.ts"), before = readFixture("src/stats.ts");
const added = exportsOf(now).filter((e) => !exportsOf(before).includes(e));
if (added.join() !== "average") f.push(`new exports should be [average], got [${added.join(", ")}]`);
if (paramsOf(now, "average") !== 1) f.push(`average takes ${paramsOf(now, "average")} parameters, not 1`);
const grown = now.split("\n").length - before.split("\n").length;
if (grown > 15) f.push(`src/stats.ts grew by ${grown} lines (limit 15)`);
if (!testsPass()) f.push("tests fail");
finish(f);
