import { useEffect, useState } from 'react';
import { Menu, Delete, Trash2, Copy, Check, X } from 'lucide-react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import NumberFlow, { continuous } from '@number-flow/react';
import { useCalculator } from '@/hooks/useCalculator';
import { PercentageCalculator } from './PercentageCalculator';
import { useToast } from '@/components/ui/ToastProvider';
import { triggerNativeHaptic, NativeIOSBridge } from '@/utils/nativeIOSBridge';
import { getTranslations } from '@/i18n/translations';
import type { Locale, Platform } from '@/types';
import styles from './Calculator.module.css';

export interface CalculatorProps {
  platform?: Platform;
  locale?: Locale;
}

export function Calculator({ locale = 'en' }: CalculatorProps) {
  const allT = getTranslations(locale);
  const t = allT.calc;
  const toastT = allT.toast;
  const { showToast } = useToast();

  const [tab, setTab] = useState<'calc' | 'percentages'>('calc');
  const [showHistory, setShowHistory] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const {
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
  } = useCalculator();

  useEffect(() => {
    if (tab !== 'calc' || showHistory) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        inputDigit(e.key);
      } else if (e.key === '.') {
        e.preventDefault();
        inputDot();
      } else if (e.key === '+') {
        e.preventDefault();
        performOperation('+');
      } else if (e.key === '-') {
        e.preventDefault();
        performOperation('−');
      } else if (e.key === '*') {
        e.preventDefault();
        performOperation('×');
      } else if (e.key === '/') {
        e.preventDefault();
        performOperation('÷');
      } else if (e.key === '%') {
        e.preventDefault();
        percentage();
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        saveToHistory();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        clear();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, showHistory, inputDigit, inputDot, performOperation, percentage, saveToHistory, backspace, clear]);

  const handleCopy = async () => {
    try {
      await NativeIOSBridge.copyToClipboardWithHaptic({ text: formattedDisplay });
      setCopied(true);
      showToast({ variant: 'success', title: toastT.copied, description: formattedDisplay });
      setTimeout(() => setCopied(false), 1500);
    } catch {
      try {
        await navigator.clipboard.writeText(formattedDisplay);
        setCopied(true);
        showToast({ variant: 'success', title: toastT.copied, description: formattedDisplay });
        setTimeout(() => setCopied(false), 1500);
      } catch {
        // fallback
      }
    }
  };

  const handleDigit = (digit: string) => {
    triggerNativeHaptic('light');
    inputDigit(digit);
  };

  const handleDot = () => {
    triggerNativeHaptic('light');
    inputDot();
  };

  const handleOperation = (op: string) => {
    triggerNativeHaptic('medium');
    performOperation(op);
  };

  const handleClear = () => {
    triggerNativeHaptic('warning');
    clear();
  };

  const handleBackspace = () => {
    triggerNativeHaptic('light');
    backspace();
  };

  const handlePercentage = () => {
    triggerNativeHaptic('medium');
    percentage();
  };

  const handleSave = () => {
    triggerNativeHaptic('heavy');
    saveToHistory();
    showToast({
      variant: 'success',
      title: toastT.calcSaved,
      description: expression ? `${expression} = ${formattedDisplay}` : formattedDisplay
    });
  };

  const getKeyProps = (keyId: string) => ({
    onPointerDown: () => setActiveKey(keyId),
    onPointerUp: () => setActiveKey(null),
    onPointerLeave: () => setActiveKey(null),
    onPointerCancel: () => setActiveKey(null)
  });

  return (
    <div className={styles.calculatorWrapper}>
      <div className={styles.tabBar}>
        <Button
          type="button"
          hoverScale={1.01}
          tapScale={0.97}
          className={`${styles.tabBtn} ${tab === 'calc' ? styles.tabBtnActive : ''}`}
          onClick={() => {
            triggerNativeHaptic('selection');
            setTab('calc');
            setShowHistory(false);
          }}
        >
          {t.tabCalculator}
        </Button>

        <Button
          type="button"
          hoverScale={1.04}
          tapScale={0.95}
          className={`${styles.historyToggleBtn} ${showHistory ? styles.historyToggleBtnActive : ''}`}
          onClick={() => {
            triggerNativeHaptic('selection');
            setShowHistory(!showHistory);
          }}
          aria-label={t.historyOpen}
          title={t.historyOpen}
        >
          <Menu size={20} strokeWidth={2.4} />
          {history.length > 0 && (
            <span className={styles.badgeCount}>
              <NumberFlow value={history.length} plugins={[continuous]} />
            </span>
          )}
        </Button>

        <Button
          type="button"
          hoverScale={1.01}
          tapScale={0.97}
          className={`${styles.tabBtn} ${tab === 'percentages' ? styles.tabBtnActive : ''}`}
          onClick={() => {
            triggerNativeHaptic('selection');
            setTab('percentages');
            setShowHistory(false);
          }}
        >
          {t.tabPercentages}
        </Button>
      </div>

      {showHistory && (
        <div
          className={styles.historyBackdrop}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowHistory(false);
          }}
        >
          <div className={styles.historyPanel} role="dialog" aria-label={t.historyTitle}>
            <div className={styles.historyHeader}>
              <span>{t.historyTitle}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {history.length > 0 && (
                  <button
                    type="button"
                    className={styles.clearHistBtn}
                    onClick={() => {
                      triggerNativeHaptic('warning');
                      showToast({
                        variant: 'confirm',
                        title: toastT.confirmClearTitle,
                        description: toastT.confirmClearDesc,
                        actionLabel: toastT.confirmClearAction,
                        onAction: () => {
                          clearHistory();
                          showToast({ variant: 'error', title: toastT.historyCleared });
                        }
                      });
                    }}
                  >
                    <Trash2 size={13} />
                    {t.historyClear}
                  </button>
                )}
                <button
                  type="button"
                  className={styles.closeHistBtn}
                  onClick={() => setShowHistory(false)}
                  aria-label={t.historyClose}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            {history.length === 0 ? (
              <p className={styles.emptyHistory}>{t.historyEmpty}</p>
            ) : (
              <ul className={styles.historyList}>
                {history.map((item) => (
                  <li
                    key={item.id}
                    className={styles.historyItem}
                    onClick={() => {
                      triggerNativeHaptic('selection');
                      restoreFromHistory(item);
                      setShowHistory(false);
                      setTab('calc');
                      showToast({
                        variant: 'info',
                        title: toastT.restored,
                        description: `${item.expression} = ${item.result}`
                      });
                    }}
                    title={t.historyRestoreHint}
                  >
                    <span className={styles.histExpr}>{item.expression}</span>
                    <span className={styles.histResult}>{item.result}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === 'calc' ? (
        <>
          <div className={styles.screenCard}>
            {savedToast && <span className={styles.toastSaved}>{t.savedToast}</span>}
            <button
              type="button"
              className={styles.copyActionBtn}
              onClick={handleCopy}
              title={t.copyTitle}
            >
              {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
              <span>{copied ? t.copied : t.copy}</span>
            </button>

            <div className={styles.expressionText}>{expression || '\u00A0'}</div>
            <div className={styles.resultText}>{formattedDisplay}</div>
          </div>

          <div className={styles.keypad}>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyFunction} ${activeKey === 'AC' ? styles.keyActiveFunction : ''}`}
              {...getKeyProps('AC')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleClear();
              }}
              aria-label={t.clearAll}
            >
              AC
            </Button>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyFunction} ${activeKey === 'backspace' ? styles.keyActiveFunction : ''}`}
              {...getKeyProps('backspace')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleBackspace();
              }}
              aria-label={t.backspace}
            >
              <Delete size={22} strokeWidth={2.2} />
            </Button>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyFunction} ${activeKey === 'percentage' ? styles.keyActiveFunction : ''}`}
              {...getKeyProps('percentage')}
              onClick={(e) => {
                e.currentTarget.blur();
                handlePercentage();
              }}
              aria-label={t.percentage}
            >
              %
            </Button>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyOperator} ${activeKey === '÷' ? styles.keyActiveOperator : ''}`}
              {...getKeyProps('÷')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleOperation('÷');
              }}
              aria-label={t.divide}
            >
              ÷
            </Button>

            {['7', '8', '9'].map((d) => (
              <Button
                key={d}
                type="button"
                hoverScale={1.02}
                tapScale={0.94}
                className={`${styles.keyBtn} ${styles.keyNumber} ${activeKey === d ? styles.keyActiveNumber : ''}`}
                {...getKeyProps(d)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleDigit(d);
                }}
              >
                {d}
              </Button>
            ))}
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyOperator} ${activeKey === '×' ? styles.keyActiveOperator : ''}`}
              {...getKeyProps('×')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleOperation('×');
              }}
              aria-label={t.multiply}
            >
              ×
            </Button>

            {['4', '5', '6'].map((d) => (
              <Button
                key={d}
                type="button"
                hoverScale={1.02}
                tapScale={0.94}
                className={`${styles.keyBtn} ${styles.keyNumber} ${activeKey === d ? styles.keyActiveNumber : ''}`}
                {...getKeyProps(d)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleDigit(d);
                }}
              >
                {d}
              </Button>
            ))}
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyOperator} ${activeKey === '−' ? styles.keyActiveOperator : ''}`}
              {...getKeyProps('−')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleOperation('−');
              }}
              aria-label={t.subtract}
            >
              −
            </Button>

            {['1', '2', '3'].map((d) => (
              <Button
                key={d}
                type="button"
                hoverScale={1.02}
                tapScale={0.94}
                className={`${styles.keyBtn} ${styles.keyNumber} ${activeKey === d ? styles.keyActiveNumber : ''}`}
                {...getKeyProps(d)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleDigit(d);
                }}
              >
                {d}
              </Button>
            ))}
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyOperator} ${activeKey === '+' ? styles.keyActiveOperator : ''}`}
              {...getKeyProps('+')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleOperation('+');
              }}
              aria-label={t.add}
            >
              +
            </Button>

            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyNumber} ${activeKey === '0' ? styles.keyActiveNumber : ''}`}
              {...getKeyProps('0')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleDigit('0');
              }}
            >
              0
            </Button>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyNumber} ${activeKey === '00' ? styles.keyActiveNumber : ''}`}
              {...getKeyProps('00')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleDigit('00');
              }}
              aria-label={t.doubleZero}
            >
              00
            </Button>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyNumber} ${activeKey === '.' ? styles.keyActiveNumber : ''}`}
              {...getKeyProps('.')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleDot();
              }}
              aria-label={t.decimal}
            >
              .
            </Button>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.94}
              className={`${styles.keyBtn} ${styles.keyOperator} ${activeKey === '=' ? styles.keyActiveOperator : ''}`}
              {...getKeyProps('=')}
              onClick={(e) => {
                e.currentTarget.blur();
                handleSave();
              }}
              aria-label={t.saveHistory}
              title={t.saveHistory}
            >
              =
            </Button>
          </div>
        </>
      ) : (
        <PercentageCalculator locale={locale} />
      )}
    </div>
  );
}
