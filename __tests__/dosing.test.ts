import { describe, expect, it } from "vitest";
import {
  buildDosingLog,
  describeDosing,
  dosingMarkerPositions,
  dosingProductSuggestions,
  formatDosingAmount,
  groupDosingByDate,
  normalizeDosingLogs,
  sortedDosingLogs
} from "@/lib/domain/dosing";
import { createTank, migrateState, serializeState } from "@/lib/domain/migrate";
import type { DosingLog } from "@/lib/domain/types";
import { preserveMissingDosingLogs } from "@/lib/storage/preserve";

function dose(id: string, date: string, product = "마린포스", amount = 1.5, unit = "ml"): DosingLog {
  return { id, date, product, amount, unit };
}

describe("normalizeDosingLogs", () => {
  it("객체가 아닌 값만 버리고, 빠진 값은 기본값으로 채운다", () => {
    const logs = normalizeDosingLogs([
      { id: "a", date: "2026-12-10", product: " 마린포스 ", amount: "1.5", unit: "ml", memo: " 밤 " },
      { date: "2026-12-10", product: "박터 오리진", amount: 2 },
      null,
      "corrupt",
      [1, 2]
    ]);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toEqual({ id: "a", date: "2026-12-10", product: "마린포스", amount: 1.5, unit: "ml", memo: "밤" });
    expect(logs[1].id).toMatch(/^dose-/);
    expect(logs[1].unit).toBe("ml");
  });

  it("배열이 아니면 빈 배열", () => {
    expect(normalizeDosingLogs(undefined)).toEqual([]);
    expect(normalizeDosingLogs("x")).toEqual([]);
  });
});

describe("buildDosingLog", () => {
  it("단위를 생략하면 제품 기본 단위를 쓴다", () => {
    expect(buildDosingLog("2026-12-10", { product: "박터 오리진", amount: 2 })).toMatchObject({ unit: "방울", amount: 2 });
    expect(buildDosingLog("2026-12-10", { product: "마린포스", amount: 1.5 })).toMatchObject({ unit: "ml" });
    expect(buildDosingLog("2026-12-10", { product: "모르는 제품", amount: 1 })).toMatchObject({ unit: "ml" });
  });

  it("제품명이 없거나 양이 0 이하·숫자가 아니면 null", () => {
    expect(buildDosingLog("2026-12-10", { product: " ", amount: 1 })).toBeNull();
    expect(buildDosingLog("2026-12-10", { product: "마린포스", amount: 0 })).toBeNull();
    expect(buildDosingLog("2026-12-10", { product: "마린포스", amount: Number("abc") })).toBeNull();
  });
});

describe("정렬과 표시", () => {
  const logs = [dose("a", "2026-12-08"), dose("b", "2026-12-10", "마린니트로", 3), dose("c", "2026-12-10"), dose("d", "2026-12-09")];

  it("날짜 최신순, 같은 날짜는 저장 순서 유지", () => {
    expect(sortedDosingLogs(logs).map(log => log.id)).toEqual(["b", "c", "d", "a"]);
  });

  it("날짜별로 묶는다", () => {
    expect(groupDosingByDate(logs).map(group => [group.date, group.items.map(item => item.id)])).toEqual([
      ["2026-12-10", ["b", "c"]],
      ["2026-12-09", ["d"]],
      ["2026-12-08", ["a"]]
    ]);
  });

  it("양을 단위와 함께 보여준다", () => {
    expect(formatDosingAmount({ amount: 1.5, unit: "ml" })).toBe("1.5ml");
    expect(formatDosingAmount({ amount: 2, unit: "방울" })).toBe("2 방울");
    expect(formatDosingAmount({ amount: 0.1 + 0.2, unit: "ml" })).toBe("0.3ml");
    expect(describeDosing([dose("a", "2026-12-10"), dose("b", "2026-12-10", "마린니트로", 3)])).toBe("마린포스 1.5ml, 마린니트로 3ml");
  });

  it("추천 제품은 최근에 쓴 제품이 먼저, 기본 제품이 뒤에 온다", () => {
    const suggestions = dosingProductSuggestions([dose("a", "2026-12-01", "칼슘"), dose("b", "2026-12-05", "마린니트로", 3)]);
    expect(suggestions.slice(0, 2)).toEqual(["마린니트로", "칼슘"]);
    expect(suggestions).toContain("마린포스");
    expect(new Set(suggestions).size).toBe(suggestions.length);
  });
});

describe("dosingMarkerPositions — 그래프 도징 표시 위치", () => {
  const logDates = ["2026-12-01", "2026-12-03", "2026-12-07"];
  const xs = [0, 100, 200];

  it("수질 기록 날짜와 같은 날은 그 점에, 사이 날짜는 날짜 비율로 보간한다", () => {
    const markers = dosingMarkerPositions(logDates, xs, [
      dose("a", "2026-12-03"),
      dose("b", "2026-12-05"),
      dose("c", "2026-12-02", "마린니트로", 3),
      dose("d", "2026-12-02")
    ]);
    expect(markers.map(marker => [marker.date, marker.x, marker.items.length])).toEqual([
      ["2026-12-02", 50, 2],
      ["2026-12-03", 100, 1],
      ["2026-12-05", 150, 1]
    ]);
  });

  it("그래프 기간 밖의 도징은 빼고, 날짜가 이상한 기록도 무시한다", () => {
    const markers = dosingMarkerPositions(logDates, xs, [dose("a", "2026-11-30"), dose("b", "2026-12-08"), dose("c", "")]);
    expect(markers).toEqual([]);
  });
});

describe("migrate — 도징 기록 보존", () => {
  it("tanks[]의 도징 기록을 그대로 통과시키고, 없으면 빈 배열로 채운다", () => {
    const migrated = migrateState({
      activeTankId: "t1",
      tanks: [
        { id: "t1", name: "해수", aquariumType: "saltwater", waterLogs: [], tasks: [], livestock: [], equipment: [], dosingLogs: [dose("a", "2026-12-10")] },
        { id: "t2", name: "담수", aquariumType: "freshwater", waterLogs: [], tasks: [], livestock: [], equipment: [] }
      ]
    });
    expect(migrated.tanks[0].dosingLogs).toEqual([dose("a", "2026-12-10")]);
    expect(migrated.tanks[1].dosingLogs).toEqual([]);
    const serialized = serializeState("t1", migrated.tanks);
    expect(serialized.tanks[0].dosingLogs).toEqual([dose("a", "2026-12-10")]);
  });

  it("새 어항은 빈 도징 기록으로 시작한다", () => {
    expect(createTank("saltwater").dosingLogs).toEqual([]);
  });
});

describe("preserveMissingDosingLogs — 구버전 앱 PUT 방어", () => {
  const stored = {
    activeTankId: "t1",
    tanks: [{ id: "t1", waterLogs: [], dosingLogs: [dose("a", "2026-12-10")] }, { id: "t2", waterLogs: [] }]
  };

  it("도징 필드가 아예 없는 탱크는 저장돼 있던 기록을 이어 붙인다", () => {
    const incoming = { activeTankId: "t1", tanks: [{ id: "t1", waterLogs: [{ date: "2026-12-11" }] }, { id: "t2", waterLogs: [] }] };
    const result = preserveMissingDosingLogs(incoming, stored) as typeof incoming & { tanks: Array<{ dosingLogs?: DosingLog[] }> };
    expect(result.tanks[0].dosingLogs).toEqual([dose("a", "2026-12-10")]);
    expect(result.tanks[0]).toMatchObject({ waterLogs: [{ date: "2026-12-11" }] });
    expect("dosingLogs" in result.tanks[1]).toBe(false);
  });

  it("새 앱이 보낸 빈 배열은 삭제로 보고 그대로 둔다", () => {
    const incoming = { activeTankId: "t1", tanks: [{ id: "t1", waterLogs: [], dosingLogs: [] }] };
    expect(preserveMissingDosingLogs(incoming, stored)).toBe(incoming);
  });

  it("저장된 상태가 없거나 깨져 있으면 들어온 값을 그대로 쓴다", () => {
    const incoming = { tanks: [{ id: "t1" }] };
    expect(preserveMissingDosingLogs(incoming, null)).toBe(incoming);
    expect(preserveMissingDosingLogs(incoming, { tanks: "x" })).toBe(incoming);
    expect(preserveMissingDosingLogs("not-object", stored)).toBe("not-object");
  });
});
