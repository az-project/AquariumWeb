"use client";

// 첨가제 도징 기록 — 수질 뷰 안의 입력 패널 + 날짜별 최근 도징 목록
import { useMemo, useState, type FormEvent } from "react";
import {
  DOSING_PRODUCTS,
  DOSING_UNITS,
  buildDosingLog,
  dosingProductSuggestions,
  formatDosingAmount,
  groupDosingByDate
} from "@/lib/domain/dosing";
import type { DosingLog, Tank } from "@/lib/domain/types";
import { useAppStore } from "@/lib/state/store";
import { RefreshIcon, TrashIcon } from "@/components/ui/ActionIcons";

const VISIBLE_DAYS = 10;
const CHIP_COUNT = 6;

interface DosingFormState {
  date: string;
  product: string;
  amount: string;
  unit: string;
  memo: string;
}

/** 브라우저 현지 날짜 (새벽에 기록해도 전날 UTC 날짜로 밀리지 않게) */
function localToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function emptyForm(date = localToday()): DosingFormState {
  return { date, product: "", amount: "", unit: "ml", memo: "" };
}

export function DosingPanel({ tank }: { tank: Tank }) {
  const upsertDosingLog = useAppStore(state => state.upsertDosingLog);
  const deleteDosingLog = useAppStore(state => state.deleteDosingLog);
  const [form, setForm] = useState<DosingFormState>(() => emptyForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);

  const logs = useMemo(() => tank.dosingLogs || [], [tank.dosingLogs]);
  const groups = useMemo(() => groupDosingByDate(logs), [logs]);
  const suggestions = useMemo(() => dosingProductSuggestions(logs), [logs]);
  const visibleGroups = showAll ? groups : groups.slice(0, VISIBLE_DAYS);
  const datalistId = `dosing-products-${tank.id}`;

  function update<K extends keyof DosingFormState>(key: K, value: DosingFormState[K]) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  // 기본 제품을 고르면 단위도 그 제품 기준으로 맞춘다 (박터 오리진 → 방울)
  function selectProduct(product: string) {
    const preset = DOSING_PRODUCTS.find(item => item.name === product.trim());
    setForm(prev => ({ ...prev, product, unit: preset ? preset.unit : prev.unit }));
  }

  function resetForm() {
    setEditingId(null);
    setError("");
    setForm(emptyForm());
  }

  function startEdit(log: DosingLog) {
    setEditingId(log.id);
    setError("");
    setForm({
      date: log.date || localToday(),
      product: log.product,
      amount: String(log.amount),
      unit: log.unit || "ml",
      memo: log.memo || ""
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) {
      setError("날짜를 입력해 주세요.");
      return;
    }
    const built = buildDosingLog(form.date, {
      product: form.product,
      amount: Number(form.amount),
      unit: form.unit,
      memo: form.memo
    });
    if (!built) {
      setError("제품과 양(0보다 큰 숫자)을 입력해 주세요.");
      return;
    }
    upsertDosingLog(editingId ? { ...built, id: editingId } : built);
    setEditingId(null);
    setError("");
    // 같은 날 여러 제품을 이어서 넣기 쉽게 날짜는 남겨 둔다
    setForm(prev => emptyForm(prev.date));
  }

  function handleDelete(log: DosingLog) {
    if (!window.confirm(`${log.date} ${log.product} ${formatDosingAmount(log)} 기록을 삭제할까요?`)) return;
    deleteDosingLog(log.id);
    if (editingId === log.id) resetForm();
  }

  return (
    <div className="content-grid two dosing-grid">
      <section className="panel">
        <div className="panel-heading">
          <h2>{editingId ? "도징 기록 수정" : "도징 기록"}</h2>
          <button className="surface-icon-button" type="button" aria-label="도징 입력 초기화" onClick={resetForm}>
            <RefreshIcon />
          </button>
        </div>
        <form className="form-grid" id="dosingForm" onSubmit={handleSubmit}>
          <label>
            날짜
            <input type="date" name="date" value={form.date} onChange={event => update("date", event.target.value)} />
          </label>
          <label>
            제품
            <input
              type="text"
              name="product"
              list={datalistId}
              placeholder="예: 마린포스"
              autoComplete="off"
              value={form.product}
              onChange={event => selectProduct(event.target.value)}
            />
            <datalist id={datalistId}>
              {suggestions.map(name => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <div className="dosing-chips wide" role="group" aria-label="자주 쓰는 제품">
            {suggestions.slice(0, CHIP_COUNT).map(name => (
              <button
                key={name}
                type="button"
                className={`dosing-chip ${form.product.trim() === name ? "active" : ""}`}
                aria-pressed={form.product.trim() === name}
                onClick={() => selectProduct(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <label>
            양
            <input
              type="number"
              name="amount"
              step="0.1"
              min="0"
              inputMode="decimal"
              value={form.amount}
              onChange={event => update("amount", event.target.value)}
            />
          </label>
          <label>
            단위
            <select name="unit" value={form.unit} onChange={event => update("unit", event.target.value)}>
              {[...new Set([...DOSING_UNITS, form.unit])].map(unit => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            메모
            <input
              type="text"
              name="memo"
              placeholder="선택 사항"
              autoComplete="off"
              value={form.memo}
              onChange={event => update("memo", event.target.value)}
            />
          </label>
          {error ? (
            <p className="dosing-error wide" role="alert">
              {error}
            </p>
          ) : null}
          <button className="primary-button wide" type="submit">
            {editingId ? "수정 저장" : "저장"}
          </button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>최근 도징</h2>
        </div>
        <div className="dosing-days" id="dosingDays">
          {visibleGroups.length ? (
            visibleGroups.map(group => (
              <article className="dosing-day" key={group.date || "no-date"}>
                <strong className="dosing-day-date">{group.date || "날짜 미정"}</strong>
                <ul className="dosing-entries">
                  {group.items.map(log => (
                    <li key={log.id} className={`dosing-entry ${editingId === log.id ? "is-editing" : ""}`}>
                      <button
                        type="button"
                        className="dosing-entry-main"
                        aria-label={`${log.product} ${formatDosingAmount(log)} 수정`}
                        onClick={() => startEdit(log)}
                      >
                        <span className="dosing-entry-product">{log.product || "제품 미정"}</span>
                        <span className="dosing-entry-amount">{formatDosingAmount(log)}</span>
                        {log.memo ? <small className="dosing-entry-memo">{log.memo}</small> : null}
                      </button>
                      <button
                        className="surface-icon-button danger compact"
                        type="button"
                        aria-label="도징 기록 삭제"
                        onClick={() => handleDelete(log)}
                      >
                        <TrashIcon />
                      </button>
                    </li>
                  ))}
                </ul>
              </article>
            ))
          ) : (
            <article className="task-item">
              <strong>도징 기록 없음</strong>
              <small>넣은 첨가제를 기록하면 날짜별로 모아서 보여 줘요.</small>
            </article>
          )}
        </div>
        {groups.length > VISIBLE_DAYS ? (
          <button className="text-button dosing-more" type="button" onClick={() => setShowAll(value => !value)}>
            {showAll ? "최근 10일만 보기" : `전체 ${groups.length}일 보기`}
          </button>
        ) : null}
      </section>
    </div>
  );
}
