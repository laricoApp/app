import { useCallback, useEffect, useState } from 'react';
import type { CalculationHistoryItem } from '@/types';

const HISTORY_STORAGE_KEY = 'larico_calc_history_v1';
const MAX_HISTORY_ITEMS = 50;

export function formatNumberWithCommas(raw: string): string {
  if (!raw || raw === 'Error') return raw || '0';
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPart, decPart] = unsigned.split('.');
  const formattedInt = (intPart || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const prefix = negative ? '-' : '';
  return decPart !== undefined ? `${prefix}${formattedInt}.${decPart}` : `${prefix}${formattedInt}`;
}

function cleanFloat(num: number): string {
  if (!Number.isFinite(num)) return 'Error';
  const rounded = Number(num.toPrecision(12));
  return String(rounded);
}

function compute(left: number, op: string, right: number): string {
  switch (op) {
    case '+':
      return cleanFloat(left + right);
    case '−':
    case '-':
      return cleanFloat(left - right);
    case '×':
    case '*':
      return cleanFloat(left * right);
    case '÷':
    case '/':
      if (right === 0) return 'Error';
      return cleanFloat(left / right);
    default:
      return String(right);
  }
}

function loadInitialHistory(): CalculationHistoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function useCalculator() {
  const [current, setCurrent] = useState<string>('0');
  const [previous, setPrevious] = useState<string | null>(null);
  const [operator, setOperator] = useState<string | null>(null);
  const [waitingForOperand, setWaitingForOperand] = useState<boolean>(false);
  const [history, setHistory] = useState<CalculationHistoryItem[]>(loadInitialHistory);
  const [savedToast, setSavedToast] = useState<boolean>(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // Ignore quota errors
    }
  }, [history]);

  const inputDigit = useCallback(
    (digit: string) => {
      if (current === 'Error') {
        setCurrent(digit === '00' ? '0' : digit);
        setWaitingForOperand(false);
        return;
      }

      if (waitingForOperand) {
        setCurrent(digit === '00' ? '0' : digit);
        setWaitingForOperand(false);
        return;
      }

      if (current === '0') {
        setCurrent(digit === '00' || digit === '0' ? '0' : digit);
        return;
      }

      if (current.replace('.', '').length >= 14) return;
      setCurrent(current + digit);
    },
    [current, waitingForOperand]
  );

  const inputDot = useCallback(() => {
    if (current === 'Error') {
      setCurrent('0.');
      setWaitingForOperand(false);
      return;
    }

    if (waitingForOperand) {
      setCurrent('0.');
      setWaitingForOperand(false);
      return;
    }

    if (!current.includes('.')) {
      setCurrent(current + '.');
    }
  }, [current, waitingForOperand]);

  const performOperation = useCallback(
    (nextOp: string) => {
      if (current === 'Error') {
        setPrevious(null);
        setOperator(null);
        setCurrent('0');
        return;
      }

      if (previous !== null && operator && !waitingForOperand) {
        const result = compute(parseFloat(previous), operator, parseFloat(current));
        setCurrent(result);
        setPrevious(result === 'Error' ? null : result);
        setOperator(result === 'Error' ? null : nextOp);
        setWaitingForOperand(true);
        return;
      }

      setPrevious(current);
      setOperator(nextOp);
      setWaitingForOperand(true);
    },
    [current, operator, previous, waitingForOperand]
  );

  const saveToHistory = useCallback(() => {
    if (current === 'Error') return;

    let finalExpr = formatNumberWithCommas(current);
    let finalResult = current;

    if (previous !== null && operator) {
      const rightVal = waitingForOperand ? previous : current;
      finalExpr = `${formatNumberWithCommas(previous)} ${operator} ${formatNumberWithCommas(rightVal)}`;
      finalResult = compute(parseFloat(previous), operator, parseFloat(rightVal));
      setCurrent(finalResult);
      setPrevious(null);
      setOperator(null);
      setWaitingForOperand(true);
    }

    if (finalResult === 'Error') return;

    const item: CalculationHistoryItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      expression: finalExpr,
      result: formatNumberWithCommas(finalResult),
      timestamp: Date.now()
    };

    setHistory((prev) => [item, ...prev].slice(0, MAX_HISTORY_ITEMS));
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1600);
  }, [current, operator, previous, waitingForOperand]);

  const clear = useCallback(() => {
    setCurrent('0');
    setPrevious(null);
    setOperator(null);
    setWaitingForOperand(false);
  }, []);

  const backspace = useCallback(() => {
    if (waitingForOperand || current === 'Error') {
      setCurrent('0');
      setWaitingForOperand(false);
      return;
    }

    if (current.length <= 1 || (current.length === 2 && current.startsWith('-'))) {
      setCurrent('0');
      return;
    }

    setCurrent(current.slice(0, -1));
  }, [current, waitingForOperand]);

  const percentage = useCallback(() => {
    if (current === 'Error') return;
    const val = parseFloat(current);
    if (Number.isNaN(val)) return;

    if (previous !== null && operator) {
      const base = parseFloat(previous);
      const pct = operator === '+' || operator === '−' ? (base * val) / 100 : val / 100;
      setCurrent(cleanFloat(pct));
    } else {
      setCurrent(cleanFloat(val / 100));
    }
    setWaitingForOperand(false);
  }, [current, operator, previous]);

  const clearHistory = useCallback(() => {
    setHistory([]);
  }, []);

  const restoreFromHistory = useCallback((item: CalculationHistoryItem) => {
    const raw = item.result.replace(/,/g, '');
    setCurrent(raw || '0');
    setPrevious(null);
    setOperator(null);
    setWaitingForOperand(false);
  }, []);

  const expression =
    previous !== null && operator
      ? `${formatNumberWithCommas(previous)} ${operator}${waitingForOperand ? '' : ` ${formatNumberWithCommas(current)}`}`
      : '';

  const formattedDisplay = formatNumberWithCommas(current);

  return {
    formattedDisplay,
    expression,
    history,
    savedToast,
    inputDigit,
    inputDot,
    performOperation,
    saveToHistory,
    clear,
    backspace,
    percentage,
    clearHistory,
    restoreFromHistory
  };
}
