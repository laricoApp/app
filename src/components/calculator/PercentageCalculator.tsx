import { useState, type ChangeEvent } from 'react';
import NumberFlow, { continuous } from '@number-flow/react';
import { getTranslations } from '@/i18n/translations';
import type { Locale } from '@/types';
import styles from './PercentageCalculator.module.css';

export interface PercentageCalculatorProps {
  locale?: Locale;
}

export function PercentageCalculator({ locale = 'en' }: PercentageCalculatorProps) {
  const t = getTranslations(locale).pct;

  // Card 1: What is X% of Y?
  const [pct1, setPct1] = useState('');
  const [val1, setVal1] = useState('');

  // Card 2: X is what % of Y?
  const [part2, setPart2] = useState('');
  const [total2, setTotal2] = useState('');

  // Card 3: Increase / Decrease X by Y%
  const [base3, setBase3] = useState('');
  const [pct3, setPct3] = useState('');

  const handleNumericChange =
    (setter: (v: string) => void) => (e: ChangeEvent<HTMLInputElement>) => {
      let val = e.target.value.replace(/[^0-9.]/g, '');
      const parts = val.split('.');
      if (parts.length > 2) {
        val = parts[0] + '.' + parts.slice(1).join('');
      }
      setter(val);
    };

  const calc1 = (): number | null => {
    const p = parseFloat(pct1);
    const v = parseFloat(val1);
    if (Number.isNaN(p) || Number.isNaN(v)) return null;
    return Number(((p / 100) * v).toFixed(2));
  };

  const calc2 = (): number | null => {
    const p = parseFloat(part2);
    const tot = parseFloat(total2);
    if (Number.isNaN(p) || Number.isNaN(tot) || tot === 0) return null;
    return Number(((p / tot) * 100).toFixed(2));
  };

  const calc3 = (): { increase: number; decrease: number } | null => {
    const b = parseFloat(base3);
    const p = parseFloat(pct3);
    if (Number.isNaN(b) || Number.isNaN(p)) return null;
    const delta = (b * p) / 100;
    return {
      increase: Number((b + delta).toFixed(2)),
      decrease: Number((b - delta).toFixed(2))
    };
  };

  const res1 = calc1();
  const res2 = calc2();
  const res3 = calc3();

  return (
    <div className={styles.wrapper}>
      <div className={styles.card}>
        <h3 className={styles.cardTitle}>{t.card1Title}</h3>
        <div className={styles.inputsRow}>
          <input
            type="text"
            inputMode="decimal"
            className={styles.inputField}
            placeholder={t.card1PctPlaceholder}
            value={pct1}
            onChange={handleNumericChange(setPct1)}
            aria-label={t.card1Title}
          />
          <span className={styles.separatorText}>{t.card1Sep}</span>
          <input
            type="text"
            inputMode="decimal"
            className={styles.inputField}
            placeholder={t.card1ValPlaceholder}
            value={val1}
            onChange={handleNumericChange(setVal1)}
            aria-label={t.card1ValPlaceholder}
          />
        </div>
        <div className={`${styles.resultBox} ${res1 !== null ? styles.resultBoxActive : ''}`}>
          {res1 !== null ? (
            <NumberFlow value={res1} plugins={[continuous]} className={styles.resultValue} />
          ) : (
            <span className={styles.resultPlaceholder}>--</span>
          )}
        </div>
      </div>

      <div className={styles.card}>
        <h3 className={styles.cardTitle}>{t.card2Title}</h3>
        <div className={styles.inputsRow}>
          <input
            type="text"
            inputMode="decimal"
            className={styles.inputField}
            placeholder={t.card2PartPlaceholder}
            value={part2}
            onChange={handleNumericChange(setPart2)}
            aria-label={t.card2PartPlaceholder}
          />
          <span className={styles.separatorText}>{t.card2Sep}</span>
          <input
            type="text"
            inputMode="decimal"
            className={styles.inputField}
            placeholder={t.card2TotalPlaceholder}
            value={total2}
            onChange={handleNumericChange(setTotal2)}
            aria-label={t.card2TotalPlaceholder}
          />
        </div>
        <div className={`${styles.resultBox} ${res2 !== null ? styles.resultBoxActive : ''}`}>
          {res2 !== null ? (
            <NumberFlow value={res2} suffix="%" plugins={[continuous]} className={styles.resultValue} />
          ) : (
            <span className={styles.resultPlaceholder}>--</span>
          )}
        </div>
      </div>

      <div className={styles.card}>
        <h3 className={styles.cardTitle}>{t.card3Title}</h3>
        <div className={styles.inputsRow}>
          <input
            type="text"
            inputMode="decimal"
            className={styles.inputField}
            placeholder={t.card3BasePlaceholder}
            value={base3}
            onChange={handleNumericChange(setBase3)}
            aria-label={t.card3BasePlaceholder}
          />
          <span className={styles.separatorText}>±</span>
          <input
            type="text"
            inputMode="decimal"
            className={styles.inputField}
            placeholder={t.card3PctPlaceholder}
            value={pct3}
            onChange={handleNumericChange(setPct3)}
            aria-label={t.card3PctPlaceholder}
          />
        </div>
        <div className={`${styles.resultBox} ${res3 !== null ? styles.resultBoxActive : ''}`}>
          {res3 !== null ? (
            <div className={styles.doubleResult}>
              <div className={styles.resultSubItem}>
                <span className={styles.resultSubLabel}>{t.card3Increase}</span>
                <NumberFlow value={res3.increase} plugins={[continuous]} className={styles.resultSubValPlus} />
              </div>
              <div className={styles.dividerVertical} />
              <div className={styles.resultSubItem}>
                <span className={styles.resultSubLabel}>{t.card3Decrease}</span>
                <NumberFlow value={res3.decrease} plugins={[continuous]} className={styles.resultSubValMinus} />
              </div>
            </div>
          ) : (
            <span className={styles.resultPlaceholder}>--</span>
          )}
        </div>
      </div>
    </div>
  );
}
