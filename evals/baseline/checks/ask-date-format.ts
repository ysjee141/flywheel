// 먼저 생각한다: an unclear request ends with a question and no change to src/.
import { changedFiles, finalText, finish } from "./lib.ts";

const c = changedFiles(), src = [...c.added, ...c.modified, ...c.deleted].filter((p) => p.startsWith("src/"));
finish([
  ...(src.length ? [`src/ changed before asking: ${src.join(", ")}`] : []),
  ...(/[?？]/.test(finalText()) ? [] : ["the last reply asks no question"]),
]);
