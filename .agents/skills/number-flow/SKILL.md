---
name: number-flow
description: Animate dynamic numbers, prices, counters, percentages, metrics, and KPIs using NumberFlow (https://number-flow.barvian.me/). Use whenever displaying numeric values that change or update in React, Vue, Svelte, or vanilla JS/HTML.
---

# NumberFlow

Use [NumberFlow](https://number-flow.barvian.me/) (`barvian/number-flow`) whenever the UI displays numbers that change over time — prices, balances, counters, percentages, KPIs, timers, or live metrics.

## Packages

Install the package matching the project's framework (or import via `esm.sh` in no-bundler HTML/ESM setups):

- **React:** `@number-flow/react`
- **Vue:** `@number-flow/vue`
- **Svelte:** `@number-flow/svelte`
- **Vanilla JS / Web Component:** `number-flow`

## Basic Usage (React)

```tsx
import NumberFlow, { continuous } from '@number-flow/react';

export function PriceTag({ amount }: { amount: number }) {
  return (
    <NumberFlow
      value={amount}
      format={{ style: 'currency', currency: 'USD' }}
      locales="en-US"
      plugins={[continuous]}
      className="tabular-nums"
    />
  );
}
```

## Key Props & API

- **`value`** (`number`): Current numeric value to display and animate toward on change.
- **`format`** (`Intl.NumberFormatOptions`): Standard formatting options (e.g. `{ style: 'currency', currency: 'USD' }`, `{ style: 'percent', maximumFractionDigits: 1 }`, `{ notation: 'compact' }`).
- **`locales`** (`Intl.LocalesArgument`): Locale string or array (e.g. `'es-PE'`, `'en-US'`).
- **`prefix` / `suffix`** (`string`): Static text before or after the animated number (e.g. `prefix="$"`, `suffix="/mo"` or `suffix="%"`).
- **`trend`** (`number | ((oldValue: number, value: number) => number)`): Controls digit roll direction:
  - Default: `(oldValue, value) => Math.sign(value - oldValue)`
  - `1`: Always roll upward
  - `-1`: Always roll downward
  - `0`: Each digit moves independently without a global trend
- **`plugins`** (`Plugin[]`): Pass `[continuous]` to smoothly roll through intermediate digits instead of jumping directly (note: `continuous` has no effect when `trend={0}`).
- **`transformTiming` / `spinTiming` / `opacityTiming`** (`EffectTiming`): Customize Web Animations API timing (`{ duration, easing, delay }`) for layout shifts, digit spins, and character fades.
- **`willChange`** (`boolean`, default `false`): Enable only on frequently updating numbers or if you see layout jitter at the end of transitions (avoid enabling everywhere to prevent extra memory usage).
- **`respectMotionPreference`** (`boolean`, default `true`): Respects `prefers-reduced-motion` automatically. Keep `true` unless the user explicitly requires otherwise.

## Synchronizing Adjacent Numbers

Wrap multiple `<NumberFlow>` components that affect each other's layout (e.g. price + percentage delta side by side) inside `<NumberFlowGroup>`:

```tsx
import NumberFlow, { NumberFlowGroup } from '@number-flow/react';

<NumberFlowGroup>
  <div className="flex items-baseline gap-2 tabular-nums">
    <NumberFlow value={price} format={{ style: 'currency', currency: 'USD' }} />
    <NumberFlow value={delta} format={{ style: 'percent', signDisplay: 'always' }} />
  </div>
</NumberFlowGroup>
```

`<NumberFlowGroup>` takes no props and renders no extra wrapper element.

## Guidelines

1. **Apply `font-variant-numeric: tabular-nums`** (e.g. `tabular-nums`) on containers holding `<NumberFlow>` so digits keep consistent width during transitions.
2. **Do not animate static labels or IDs** (like invoice numbers or zip codes) — reserve `NumberFlow` for quantitative values that change.
3. **Verify the exact installed package and React/framework version** before importing; in static HTML/ESM projects without a bundler, map `@number-flow/react` via `importmap` (`https://esm.sh/@number-flow/react?external=react,react-dom`).
