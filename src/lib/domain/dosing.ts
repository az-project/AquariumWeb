// 첨가제 도징 기록 — 정규화, 정렬, 표시용 헬퍼. 서버(MCP, 단축어)와 클라이언트가 함께 쓴다.
import type { DosingLog } from "./types";

export interface DosingProductPreset {
  name: string;
  /** 받아쓰기에서 이 제품으로 알아들을 말 (공백 없이 적는다. 매칭할 때 글자 사이 공백은 무시) */
  aliases: string[];
  unit: string;
}

/** 입력 칸 추천과 시리 단축어 인식에 쓰는 기본 제품 목록 */
export const DOSING_PRODUCTS: DosingProductPreset[] = [
  { name: "마린포스", aliases: ["마린포스", "포스"], unit: "ml" },
  { name: "마린니트로", aliases: ["마린니트로", "니트로"], unit: "ml" },
  { name: "박터 오리진", aliases: ["박터오리진", "박터", "오리진"], unit: "방울" },
  { name: "시아노 파이터", aliases: ["시아노파이터", "시아노"], unit: "방울" },
  { name: "마이크로박터 클린", aliases: ["마이크로박터클린", "마이크로박터", "마박클린", "마박", "클린"], unit: "ml" }
];

export const DOSING_UNITS = ["ml", "방울", "g"] as const;

export const DEFAULT_DOSING_UNIT = "ml";

export interface DosingInput {
  product: string;
  amount: number;
  unit?: string;
  memo?: string;
}

export function createDosingId(): string {
  return `dose-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultUnitFor(product: string): string {
  const preset = DOSING_PRODUCTS.find(item => item.name === product.trim());
  return preset?.unit || DEFAULT_DOSING_UNIT;
}

/**
 * 저장된 도징 기록을 정리한다. 데이터 유실을 막기 위해 객체가 아닌 값만 버리고,
 * 빠진 값은 기본값으로 채운다 (id가 없으면 새로 만든다).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export function normalizeDosingLogs(value: unknown): DosingLog[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item: any) => item && typeof item === "object" && !Array.isArray(item))
    .map((item: any) => {
      const amount = Number(item.amount);
      const log: DosingLog = {
        id: typeof item.id === "string" && item.id ? item.id : createDosingId(),
        date: String(item.date || ""),
        product: String(item.product ?? "").trim(),
        amount: Number.isFinite(amount) ? amount : 0,
        unit: String(item.unit || DEFAULT_DOSING_UNIT)
      };
      if (item.memo !== undefined && item.memo !== null && String(item.memo).trim()) log.memo = String(item.memo).trim();
      return log;
    });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** 입력값으로 새 도징 기록을 만든다. 제품명이 비었거나 양이 숫자가 아니면 null. */
export function buildDosingLog(date: string, input: DosingInput): DosingLog | null {
  const product = String(input.product ?? "").trim();
  const amount = Number(input.amount);
  if (!product || !Number.isFinite(amount) || amount <= 0) return null;
  const log: DosingLog = {
    id: createDosingId(),
    date,
    product,
    amount,
    unit: String(input.unit || "").trim() || defaultUnitFor(product)
  };
  const memo = String(input.memo ?? "").trim();
  if (memo) log.memo = memo;
  return log;
}

/** 날짜 최신순. 같은 날짜는 저장된 순서를 유지한다. */
export function sortedDosingLogs(logs: DosingLog[]): DosingLog[] {
  return logs
    .map((log, index) => ({ log, index }))
    .sort((a, b) => (b.log.date || "").localeCompare(a.log.date || "") || a.index - b.index)
    .map(item => item.log);
}

export function groupDosingByDate(logs: DosingLog[]): Array<{ date: string; items: DosingLog[] }> {
  const groups: Array<{ date: string; items: DosingLog[] }> = [];
  for (const log of sortedDosingLogs(logs)) {
    const last = groups[groups.length - 1];
    if (last && last.date === log.date) last.items.push(log);
    else groups.push({ date: log.date, items: [log] });
  }
  return groups;
}

export function formatDosingAmount(log: Pick<DosingLog, "amount" | "unit">): string {
  const amount = Number.isFinite(log.amount) ? Number(log.amount.toFixed(3)).toString() : "-";
  const unit = log.unit || DEFAULT_DOSING_UNIT;
  // "1.5ml"처럼 영문 단위는 붙이고, "2 방울"처럼 한글 단위는 띄운다.
  return /^[a-z]+$/i.test(unit) ? `${amount}${unit}` : `${amount} ${unit}`;
}

export function describeDosing(logs: Array<Pick<DosingLog, "product" | "amount" | "unit">>): string {
  return logs.map(log => `${log.product} ${formatDosingAmount(log)}`).join(", ");
}

function dayNumber(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) ? time / 86400000 : null;
}

export interface DosingMarker {
  date: string;
  x: number;
  items: DosingLog[];
}

/**
 * 수질 그래프에 도징 표시를 놓을 x 위치. 그래프 x축은 기록 순번(날짜 간격 아님)이라,
 * 도징한 날짜를 앞뒤 수질 기록 날짜 사이에서 날짜 비율로 보간한다.
 * 그래프에 그려진 기간(첫 기록 ~ 마지막 기록) 밖의 도징은 빠진다.
 */
export function dosingMarkerPositions(logDates: string[], xs: number[], dosingLogs: DosingLog[]): DosingMarker[] {
  const points = logDates
    .map((date, index) => ({ day: dayNumber(date), x: xs[index] }))
    .filter((point): point is { day: number; x: number } => point.day !== null && Number.isFinite(point.x));
  if (!points.length) return [];
  const first = points[0];
  const last = points[points.length - 1];
  const markers: DosingMarker[] = [];
  for (const group of groupDosingByDate(dosingLogs)) {
    const day = dayNumber(group.date);
    if (day === null || day < first.day || day > last.day) continue;
    let x = first.x;
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index];
      if (day === point.day) {
        x = point.x;
        break;
      }
      const next = points[index + 1];
      if (next && day > point.day && day < next.day) {
        x = point.x + ((next.x - point.x) * (day - point.day)) / (next.day - point.day);
        break;
      }
    }
    markers.push({ date: group.date, x, items: group.items });
  }
  return markers.sort((a, b) => a.x - b.x);
}

/** 입력 칸 추천용 — 기본 제품 + 최근에 쓴 제품(최근 순) */
export function dosingProductSuggestions(logs: DosingLog[]): string[] {
  const names = new Set<string>();
  for (const log of sortedDosingLogs(logs)) if (log.product) names.add(log.product);
  for (const preset of DOSING_PRODUCTS) names.add(preset.name);
  return [...names];
}
