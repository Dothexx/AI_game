import fs from "node:fs";
import path from "node:path";

// 先写临时文件再改名。中途崩掉最多留下一个 .tmp，不会留下半个 JSON 把存档毁掉。
export function writeJsonAtomic(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || (code !== "EPERM" && code !== "EBUSY") || attempt >= 5) throw error;
      // Windows 的短暂文件占用会阻止替换。保留临时文件，稍后重试同一次提交。
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (attempt + 1));
    }
  }
}

// 读不出来就返回 null，让调用方决定是报错、重建还是当作空档。
export function readJson<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch (err) {
    console.error(`读不了 ${file}`, err);
    return null;
  }
}
