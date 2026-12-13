import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callReefLogTool, handleReefLogMcpRequest } from "@/lib/mcp/reef-log";
import type { DosingLog } from "@/lib/domain/types";

let tmpDir: string;
const env = { ...process.env };

function writeState(state: unknown) {
  fs.writeFileSync(path.join(tmpDir, "state.json"), JSON.stringify(state));
}

function readState() {
  return JSON.parse(fs.readFileSync(path.join(tmpDir, "state.json"), "utf8"));
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await callReefLogTool(name, args);
  return JSON.parse(result.content[0].text);
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aquarium-mcp-"));
  process.env.DATA_DIR = tmpDir;
  process.env.STORAGE_DRIVER = "file";
  writeState({
    activeTankId: "t1",
    tanks: [
      {
        id: "t1",
        name: "Under the sea",
        aquariumType: "saltwater",
        waterLogs: [{ date: "2026-12-10", kh: 7.9, no3: 12.4 }],
        tasks: [],
        livestock: [],
        equipment: []
      }
    ]
  });
});

afterEach(() => {
  process.env = { ...env };
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("reeflog_add_water_log", () => {
  it("같은 날짜 기록의 다른 항목(KH 등)을 지우지 않고 보낸 항목만 바꾼다", async () => {
    const result = await call("reeflog_add_water_log", { date: "2026-12-10", po4: 0.05 });
    expect(result.log).toEqual({ date: "2026-12-10", kh: 7.9, no3: 12.4, po4: 0.05 });
    expect(readState().tanks[0].waterLogs).toEqual([{ date: "2026-12-10", kh: 7.9, no3: 12.4, po4: 0.05 }]);
  });

  it("새 날짜는 추가하고 날짜순으로 정렬한다", async () => {
    await call("reeflog_add_water_log", { date: "2026-12-09", no3: 11 });
    expect(readState().tanks[0].waterLogs.map((log: { date: string }) => log.date)).toEqual(["2026-12-09", "2026-12-10"]);
  });
});

describe("도징 기록 도구", () => {
  it("한 제품과 여러 제품(items)을 추가하고 최신순으로 조회한다", async () => {
    const single = await call("reeflog_add_dosing_log", { date: "2026-12-09", product: "마린포스", amount: 1.5 });
    expect(single.logs).toHaveLength(1);
    expect(single.logs[0]).toMatchObject({ date: "2026-12-09", product: "마린포스", amount: 1.5, unit: "ml" });

    const multi = await call("reeflog_add_dosing_log", {
      date: "2026-12-10",
      items: [
        { product: "마린포스", amount: 1.5 },
        { product: "마린니트로", amount: 3, memo: "목표 20" },
        { product: "박터 오리진", amount: 2 }
      ]
    });
    expect(multi.logs.map((log: DosingLog) => `${log.product}:${log.amount}${log.unit}`)).toEqual([
      "마린포스:1.5ml",
      "마린니트로:3ml",
      "박터 오리진:2방울"
    ]);

    const listed: DosingLog[] = await call("reeflog_list_dosing_logs", {});
    expect(listed.map(log => log.date)).toEqual(["2026-12-10", "2026-12-10", "2026-12-10", "2026-12-09"]);
    expect(listed[1].memo).toBe("목표 20");

    const onlyPhos: DosingLog[] = await call("reeflog_list_dosing_logs", { product: "포스", from: "2026-12-10" });
    expect(onlyPhos).toHaveLength(1);

    const tanks = await call("reeflog_list_tanks");
    expect(tanks[0].dosingLogCount).toBe(4);
    // 수질 기록은 그대로
    expect(readState().tanks[0].waterLogs).toEqual([{ date: "2026-12-10", kh: 7.9, no3: 12.4 }]);
  });

  it("잘못된 항목이 하나라도 있으면 아무것도 저장하지 않는다", async () => {
    await expect(
      callReefLogTool("reeflog_add_dosing_log", { date: "2026-12-10", items: [{ product: "마린포스", amount: 1.5 }, { product: "", amount: 3 }] })
    ).rejects.toThrow(/Invalid dosing item at 1/);
    await expect(callReefLogTool("reeflog_add_dosing_log", { date: "2026/12/10", product: "마린포스", amount: 1 })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(callReefLogTool("reeflog_add_dosing_log", { date: "2026-12-10" })).rejects.toThrow(/required/);
    expect(readState().tanks[0].dosingLogs).toBeUndefined();
  });

  it("날짜를 생략하면 오늘(서울 기준)로 저장한다", async () => {
    const result = await call("reeflog_add_dosing_log", { product: "마린니트로", amount: 3 });
    expect(result.logs[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("id로 한 건을 삭제한다", async () => {
    const added = await call("reeflog_add_dosing_log", {
      date: "2026-12-10",
      items: [{ product: "마린포스", amount: 1.5 }, { product: "마린니트로", amount: 3 }]
    });
    const removed = await call("reeflog_delete_dosing_log", { id: added.logs[0].id });
    expect(removed.deleted.product).toBe("마린포스");
    expect(readState().tanks[0].dosingLogs.map((log: DosingLog) => log.product)).toEqual(["마린니트로"]);
    await expect(callReefLogTool("reeflog_delete_dosing_log", { id: "nope" })).rejects.toThrow(/not found/);
  });
});

describe("MCP tools/list", () => {
  it("도징 도구를 노출한다", async () => {
    const response = await handleReefLogMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = (response as { result: { tools: Array<{ name: string }> } }).result.tools.map(tool => tool.name);
    expect(names).toEqual(expect.arrayContaining(["reeflog_add_dosing_log", "reeflog_list_dosing_logs", "reeflog_delete_dosing_log"]));
  });
});
