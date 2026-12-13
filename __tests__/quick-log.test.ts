import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { mergeWaterLog, parseQuickLogText, todayInTimeZone } from "@/lib/shortcut/quick-log";
import { POST } from "../app/api/quick-log/route";

const TODAY = "2026-10-18";

describe("parseQuickLogText", () => {
  it("받아쓰기 문장에서 날짜와 수치를 뽑는다", () => {
    expect(parseQuickLogText("오늘 인산염 0.01 질산염 3.0", TODAY)).toEqual({ date: TODAY, values: { po4: 0.01, no3: 3 } });
  });

  it("아질산염을 질산염으로 오인하지 않는다", () => {
    expect(parseQuickLogText("질산염 5 아질산염 0.1", TODAY).values).toEqual({ no3: 5, no2: 0.1 });
  });

  it("어제, 영문 표기, 쉼표, 단위를 처리한다", () => {
    expect(parseQuickLogText("어제 PO4 0.03ppm, NO3 10, KH 8.2 염도 1.025", TODAY)).toEqual({
      date: "2026-10-17",
      values: { po4: 0.03, no3: 10, kh: 8.2, salinity: 1.025 }
    });
  });

  it("한글로 읽은 숫자를 처리한다", () => {
    expect(parseQuickLogText("인산염 영점영일 질산염 삼점영 온도 이십오", TODAY).values).toEqual({ po4: 0.01, no3: 3, temp: 25 });
  });

  it("받아쓰기의 여러 소수점 표기를 처리한다", () => {
    expect(parseQuickLogText("인산염 0점01 질산염 3점0", TODAY).values).toEqual({ po4: 0.01, no3: 3 });
    expect(parseQuickLogText("인산염 0 점 01 질산염 3 . 0", TODAY).values).toEqual({ po4: 0.01, no3: 3 });
    expect(parseQuickLogText("인산염 0,01 질산염 3", TODAY).values).toEqual({ po4: 0.01, no3: 3 });
    expect(parseQuickLogText("인산염 영 점 영일, 질산염 삼", TODAY).values).toEqual({ po4: 0.01, no3: 3 });
  });

  it("'쩜'으로 읽은 소수점을 처리한다", () => {
    expect(parseQuickLogText("인산염 영쩜영일 질산염 삼쩜영", TODAY).values).toEqual({ po4: 0.01, no3: 3 });
    expect(parseQuickLogText("인산염 0쩜01 질산염 3쩜0", TODAY).values).toEqual({ po4: 0.01, no3: 3 });
  });

  it("키워드 사이에 끼어든 공백을 처리한다", () => {
    expect(parseQuickLogText("인 산염 0.01 질산 염 3", TODAY).values).toEqual({ po4: 0.01, no3: 3 });
  });

  it("날짜를 말하지 않으면 date가 없다", () => {
    expect(parseQuickLogText("인산염은 0.02", TODAY)).toEqual({ values: { po4: 0.02 } });
  });

  it("수치가 없으면 빈 값을 돌려준다", () => {
    expect(parseQuickLogText("안녕하세요", TODAY).values).toEqual({});
  });
});

describe("parseQuickLogText — 도징", () => {
  it("첨가제 이름과 양을 도징으로 뽑는다", () => {
    expect(parseQuickLogText("포스 1.5 니트로 3", TODAY)).toEqual({
      values: {},
      dosing: [
        { product: "마린포스", amount: 1.5, unit: "ml" },
        { product: "마린니트로", amount: 3, unit: "ml" }
      ]
    });
  });

  it("수치와 도징을 한 문장에서 같이 뽑는다", () => {
    expect(parseQuickLogText("오늘 인산염 0.05 질산염 12.4 마린포스 1.5", TODAY)).toEqual({
      date: TODAY,
      values: { po4: 0.05, no3: 12.4 },
      dosing: [{ product: "마린포스", amount: 1.5, unit: "ml" }]
    });
  });

  it("방울 단위와 고유어 수사를 처리한다", () => {
    expect(parseQuickLogText("박터 오리진 두 방울 시아노 2방울", TODAY).dosing).toEqual([
      { product: "박터 오리진", amount: 2, unit: "방울" },
      { product: "시아노 파이터", amount: 2, unit: "방울" }
    ]);
  });

  it("마이크로박터를 박터 오리진으로 오인하지 않는다", () => {
    expect(parseQuickLogText("마이크로박터 7", TODAY).dosing).toEqual([{ product: "마이크로박터 클린", amount: 7, unit: "ml" }]);
    expect(parseQuickLogText("마박 클린 5미리", TODAY).dosing).toEqual([{ product: "마이크로박터 클린", amount: 5, unit: "ml" }]);
  });

  it("한글로 읽은 소수와 양이 없는 이름을 처리한다", () => {
    expect(parseQuickLogText("포스 일점오 니트로", TODAY).dosing).toEqual([{ product: "마린포스", amount: 1.5, unit: "ml" }]);
  });
});

describe("mergeWaterLog", () => {
  it("같은 날짜의 다른 항목을 유지한다", () => {
    const { log } = mergeWaterLog([{ date: TODAY, temp: 25, po4: 0.1 }], TODAY, { po4: 0.01, no3: 3 });
    expect(log).toEqual({ date: TODAY, temp: 25, po4: 0.01, no3: 3 });
  });
});

describe("todayInTimeZone", () => {
  it("서울 기준 날짜를 계산한다", () => {
    expect(todayInTimeZone("Asia/Seoul", new Date("2026-10-17T16:00:00Z"))).toBe("2026-10-18");
  });
});

describe("POST /api/quick-log", () => {
  let tmpDir: string;
  const env = { ...process.env };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aquarium-quicklog-"));
    process.env.DATA_DIR = tmpDir;
    process.env.STORAGE_DRIVER = "file";
    process.env.REEFLOG_SHORTCUT_TOKEN = "secret-token";
    fs.writeFileSync(path.join(tmpDir, "state.json"), JSON.stringify({
      activeTankId: "t1",
      tanks: [{ id: "t1", name: "테스트", aquariumType: "saltwater", waterLogs: [{ date: "2026-01-01", temp: 25, po4: 0.1 }], tasks: [], livestock: [], equipment: [] }]
    }));
  });

  afterEach(() => {
    process.env = { ...env };
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function call(body: unknown, token = "secret-token") {
    return POST(new Request("http://localhost/api/quick-log", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    }) as unknown as NextRequest);
  }

  it("잘못된 토큰을 거부한다", async () => {
    expect((await call({ text: "인산염 0.01" }, "wrong")).status).toBe(401);
  });

  it("토큰 앞뒤의 공백과 따옴표를 무시한다", async () => {
    process.env.REEFLOG_SHORTCUT_TOKEN = ' "secret-token"\n';
    expect((await call({ text: "인산염 0.01" }, "secret-token ")).status).toBe(200);
  });

  it("환경변수에 Bearer 접두어가 들어가 있어도 인증한다", async () => {
    process.env.REEFLOG_SHORTCUT_TOKEN = "Bearer secret-token";
    expect((await call({ text: "인산염 0.01" })).status).toBe(200);
  });

  it("문장을 저장하고 기존 값과 합친다", async () => {
    const response = await call({ text: "인산염 0.01 질산염 3.0", date: "2026-01-01" });
    const json = await response.json();
    expect(response.status).toBe(200);
    expect(json.message).toBe('2026-01-01 질산염 3, 인산염 0.01 저장했어요. (들은 말: "인산염 0.01 질산염 3.0")');
    const state = JSON.parse(fs.readFileSync(path.join(tmpDir, "state.json"), "utf8"));
    expect(state.tanks[0].waterLogs).toEqual([{ date: "2026-01-01", temp: 25, po4: 0.01, no3: 3 }]);
  });

  it("수치가 없으면 400과 안내 문장을 준다", async () => {
    const response = await call({ text: "안녕" });
    expect(response.status).toBe(400);
    expect((await response.json()).message).toContain("수치를 찾지 못했어요");
  });

  it("도징만 말하면 도징 기록으로 저장하고 수질 기록은 건드리지 않는다", async () => {
    const response = await call({ text: "포스 1.5 니트로 3", date: "2026-01-01" });
    const json = await response.json();
    expect(response.status).toBe(200);
    expect(json.message).toBe('2026-01-01 마린포스 1.5ml, 마린니트로 3ml 도징 기록했어요. (들은 말: "포스 1.5 니트로 3")');
    const state = JSON.parse(fs.readFileSync(path.join(tmpDir, "state.json"), "utf8"));
    expect(state.tanks[0].waterLogs).toEqual([{ date: "2026-01-01", temp: 25, po4: 0.1 }]);
    expect(state.tanks[0].dosingLogs.map((log: { product: string; amount: number }) => [log.product, log.amount])).toEqual([
      ["마린포스", 1.5],
      ["마린니트로", 3]
    ]);
  });

  it("수치와 도징을 함께 저장한다", async () => {
    const response = await call({ text: "인산염 0.05 포스 1.5", date: "2026-01-01" });
    const json = await response.json();
    expect(json.message).toBe('2026-01-01 인산염 0.05 저장하고, 마린포스 1.5ml 도징 기록했어요. (들은 말: "인산염 0.05 포스 1.5")');
    const state = JSON.parse(fs.readFileSync(path.join(tmpDir, "state.json"), "utf8"));
    expect(state.tanks[0].waterLogs).toEqual([{ date: "2026-01-01", temp: 25, po4: 0.05 }]);
    expect(state.tanks[0].dosingLogs).toHaveLength(1);
  });

  it("JSON dosing 배열도 받는다", async () => {
    const response = await call({ dosing: [{ product: "박터 오리진", amount: 2 }], date: "2026-01-02" });
    expect(response.status).toBe(200);
    const state = JSON.parse(fs.readFileSync(path.join(tmpDir, "state.json"), "utf8"));
    expect(state.tanks[0].dosingLogs[0]).toMatchObject({ date: "2026-01-02", product: "박터 오리진", amount: 2, unit: "방울" });
  });
});
