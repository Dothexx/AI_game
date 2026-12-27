import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../src/config.js";

// 找背景图：Type-Moon Wiki（Fandom）的文件 API。沙箱里 curl 的 TLS 起不来，只能走 Node 的 fetch。
// 用法：
//   node dist/tools/fetch-art.js list <关键词>
//   node dist/tools/fetch-art.js head <文件名>
//   node dist/tools/fetch-art.js get <文件名> <输出相对路径>
// 只下载确认过是场景图的文件；下载完打印尺寸和字节数，再决定要不要压。

const API = "https://typemoon.fandom.com/api.php";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

async function api(params: Record<string, string>): Promise<Record<string, unknown>> {
  const url = API + "?" + new URLSearchParams({ format: "json", origin: "*", ...params }).toString();
  const response = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return await response.json() as Record<string, unknown>;
}

async function list(keyword: string): Promise<void> {
  const data = await api({
    action: "query", list: "allimages", aiprefix: keyword, ailimit: "60", aiprop: "url|size",
  });
  const rows = ((data.query as { allimages?: { name: string; url: string; width: number; height: number }[] })?.allimages) ?? [];
  console.log(`前缀「${keyword}」命中 ${rows.length} 个文件`);
  for (const row of rows) console.log(`${row.width}x${row.height}  ${row.name}`);
}

async function search(keyword: string): Promise<void> {
  const data = await api({ action: "query", list: "search", srsearch: keyword, srnamespace: "6", srlimit: "40" });
  const rows = ((data.query as { search?: { title: string }[] })?.search) ?? [];
  console.log(`搜索「${keyword}」命中 ${rows.length} 个文件`);
  for (const row of rows) console.log("  " + row.title);
}

async function head(name: string): Promise<void> {
  const url = "https://typemoon.fandom.com/wiki/Special:FilePath/" + encodeURIComponent(name);
  const response = await fetch(url, { method: "GET", redirect: "follow", headers: { "user-agent": UA }, signal: AbortSignal.timeout(60_000) });
  const buffer = Buffer.from(await response.arrayBuffer());
  console.log(`${name}: HTTP ${response.status} ${response.headers.get("content-type")} ${buffer.length} 字节`);
  // PNG / JPEG 的魔数，确认拿到的真是图片而不是 HTML 错误页。
  const magic = buffer.subarray(0, 4).toString("hex");
  console.log("magic " + magic + (magic.startsWith("89504e47") ? " (PNG)" : magic.startsWith("ffd8ff") ? " (JPEG)" : " (不是图片)"));
}

async function get(name: string, out: string): Promise<void> {
  const url = "https://typemoon.fandom.com/wiki/Special:FilePath/" + encodeURIComponent(name);
  const response = await fetch(url, { redirect: "follow", headers: { "user-agent": UA }, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const buffer = Buffer.from(await response.arrayBuffer());
  const magic = buffer.subarray(0, 4).toString("hex");
  if (!magic.startsWith("89504e47") && !magic.startsWith("ffd8ff")) throw new Error("不是图片：" + buffer.subarray(0, 120).toString("utf8"));
  const target = path.resolve(ROOT, out);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  console.log(`写入 ${out}  ${buffer.length} 字节  ${magic.startsWith("89504e47") ? "PNG" : "JPEG"}`);
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === "list") await list(rest[0] ?? "");
else if (mode === "search") await search(rest[0] ?? "");
else if (mode === "head") await head(rest[0] ?? "");
else if (mode === "get") await get(rest[0] ?? "", rest[1] ?? "");
else console.log("用法：list <前缀> | search <关键词> | head <文件名> | get <文件名> <输出路径>");
