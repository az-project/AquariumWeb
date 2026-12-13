// 데이터 유실 방어 — 도징 기록을 모르는 구버전 앱(열려 있던 탭 등)이 상태를 통째로 PUT해도
// 서버에 쌓인 도징 기록이 사라지지 않게 한다.

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * 들어온 상태의 탱크에 dosingLogs 필드가 "아예 없으면" 저장돼 있던 같은 탱크의 기록을 이어 붙인다.
 * 필드가 있으면(빈 배열 포함) 새 앱이 보낸 값을 그대로 원본으로 쓴다 — 삭제가 정상 반영되도록.
 */
export function preserveMissingDosingLogs(incoming: unknown, stored: unknown): unknown {
  if (!isObject(incoming) || !Array.isArray(incoming.tanks)) return incoming;
  const storedTanks = isObject(stored) && Array.isArray(stored.tanks) ? stored.tanks.filter(isObject) : [];
  if (!storedTanks.length) return incoming;
  const storedById = new Map(storedTanks.map(tank => [tank.id, tank]));

  let changed = false;
  const tanks = incoming.tanks.map(tank => {
    if (!isObject(tank) || "dosingLogs" in tank) return tank;
    const previous = storedById.get(tank.id);
    if (!previous || !Array.isArray(previous.dosingLogs) || !previous.dosingLogs.length) return tank;
    changed = true;
    return { ...tank, dosingLogs: previous.dosingLogs };
  });
  return changed ? { ...incoming, tanks } : incoming;
}
