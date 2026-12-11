// iOS 단축어(시리)용 수질 기록 엔드포인트. OAuth 대신 고정 토큰(REEFLOG_SHORTCUT_TOKEN)으로 인증한다.
// 응답의 message는 단축어가 그대로 읽어 줄 수 있는 문장이다.
import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { bearerTokenFromRequest } from "@/lib/auth/oauth";
import { describeDosing, type DosingInput } from "@/lib/domain/dosing";
import type { DosingLog, WaterLog } from "@/lib/domain/types";
import { addDosingLogValues, mergeWaterLogValues } from "@/lib/mcp/reef-log";
import {
  describeValues,
  FIELD_LABELS,
  parseQuickLogText,
  todayInTimeZone,
  type ParsedQuickLog,
  type WaterLogField
} from "@/lib/shortcut/quick-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 16 * 1024;

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: noStore });
}

// Vercel 환경변수나 단축어 헤더에 복사·붙여넣기로 섞여 들어간 공백, 따옴표, "Bearer " 접두어를 무시한다.
function cleanToken(value: string): string {
  return value.trim().replace(/^["']+|["']+$/g, "").trim().replace(/^bearer\s+/i, "").trim();
}

function tokenMatches(token: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(token).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function numericFields(body: Record<string, unknown>): ParsedQuickLog["values"] {
  const values: ParsedQuickLog["values"] = {};
  for (const field of Object.keys(FIELD_LABELS) as WaterLogField[]) {
    const raw = body[field];
    if (raw === undefined || raw === null || raw === "") continue;
    const number = Number(raw);
    if (Number.isFinite(number)) values[field] = number;
  }
  return values;
}

// JSON으로 직접 보낼 때: { "dosing": [{ "product": "마린포스", "amount": 1.5, "unit": "ml" }] }
function dosingFromBody(body: Record<string, unknown>): DosingInput[] {
  if (!Array.isArray(body.dosing)) return [];
  return body.dosing
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    .map(item => ({
      product: String(item.product ?? ""),
      amount: Number(item.amount),
      unit: item.unit === undefined || item.unit === null ? undefined : String(item.unit)
    }))
    .filter(item => item.product.trim() && Number.isFinite(item.amount) && item.amount > 0);
}

export async function POST(request: NextRequest) {
  const expected = cleanToken(process.env.REEFLOG_SHORTCUT_TOKEN || "");
  if (!expected) {
    return reply(503, { ok: false, message: "단축어 토큰이 서버에 설정되지 않았어요." });
  }
  const bearer = bearerTokenFromRequest(request);
  const headerToken = request.headers.get("x-reeflog-token");
  const token = cleanToken(bearer || headerToken || "");
  if (!token || !tokenMatches(token, expected)) {
    // 토큰 값은 노출하지 않고, 어느 헤더로 왔는지와 길이만 알려 준다.
    const source = bearer ? "authorization" : headerToken ? "x-reeflog-token" : "none";
    return reply(401, {
      ok: false,
      message: `인증에 실패했어요. 받은 헤더: ${source}, 받은 토큰 길이: ${token.length}, 서버 토큰 길이: ${expected.length}`,
      debug: { source, receivedLength: token.length, expectedLength: expected.length }
    });
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return reply(413, { ok: false, message: "요청이 너무 커요." });
  }
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw || "{}");
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return reply(400, { ok: false, message: "요청 형식이 올바르지 않아요." });
  }

  const today = todayInTimeZone(process.env.REEFLOG_TIMEZONE || "Asia/Seoul");
  const text = typeof body.text === "string" ? body.text : "";
  const parsed = text ? parseQuickLogText(text, today) : { values: {} };
  const values = { ...parsed.values, ...numericFields(body) };
  const dosing: DosingInput[] = [...(parsed.dosing || []), ...dosingFromBody(body)];
  const bodyDate = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : undefined;
  const date = bodyDate || parsed.date || today;
  const hasValues = Object.keys(values).length > 0;

  if (!hasValues && !dosing.length) {
    return reply(400, {
      ok: false,
      message: text
        ? `"${text}"에서 수치를 찾지 못했어요. 예: 인산염 0.01 질산염 3, 도징은 포스 1.5 니트로 3`
        : "저장할 수치가 없어요."
    });
  }

  try {
    const tankId = typeof body.tankId === "string" ? body.tankId : undefined;
    let log: WaterLog | undefined;
    let dosingLogs: DosingLog[] = [];
    if (hasValues) log = await mergeWaterLogValues(date, values, tankId);
    if (dosing.length) dosingLogs = await addDosingLogValues(date, dosing, tankId);
    const dayLabel = date === today ? "오늘" : date;
    const heard = text ? ` (들은 말: "${text}")` : "";
    const saved = hasValues ? `${describeValues(values)} 저장` : "";
    const dosed = dosingLogs.length ? `${describeDosing(dosingLogs)} 도징 기록` : "";
    const summary = saved && dosed ? `${saved}하고, ${dosed}했어요.` : `${saved || dosed}했어요.`;
    return reply(200, {
      ok: true,
      message: `${dayLabel} ${summary}${heard}`,
      date,
      values,
      log,
      ...(dosingLogs.length ? { dosing: dosingLogs } : {})
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Save failed";
    return reply(500, { ok: false, message: `저장에 실패했어요. ${message}` });
  }
}
